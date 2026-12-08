<?php
/**
 * ESP Flash Logger - Secured Version
 * 
 * Security layers:
 * 1. Secret key file verification (sanity check)
 * 2. Rate limiting by IP
 * 3. Input validation
 * 4. File size limits
 * 5. Origin/Referer check (a request with neither header is rejected)
 * 6. Honeypot field detection
 * 7. Known project IDs only (read from config.json on the server)
 * 8. Every JSON data file is read and written under one exclusive flock
 */

// ============================================
// CONFIGURATION
// ============================================
$config = [
    // Secret key file location - Choose one option:
    // 
    // OPTION A (Recommended): Outside web root
    // If your web root is /var/www/webinstaller/, place secret_files at /var/www/secret_files/
    'secret_key_file' => dirname(__DIR__) . '/secret_files/mykey.txt',
    'rate_limit_file' => dirname(__DIR__) . '/secret_files/rate_limits.json',
    //
    // OPTION B: Inside web root (requires .htaccess or nginx config to block access)
    // 'secret_key_file' => __DIR__ . '/secret_files/mykey.txt',
    // 'rate_limit_file' => __DIR__ . '/secret_files/rate_limits.json',
    
    // Data files (in web root, need write access)
    'counts_file' => __DIR__ . '/flash-counts.json',
    'errors_file' => __DIR__ . '/flash-errors.json',

    // Project list: only the project IDs found in this file are counted
    'projects_file' => __DIR__ . '/config.json',
    // IDs the installer itself sends that are not projects in config.json
    // (js/script.js: 'browser_check' for an unsupported browser, 'unknown'
    // for an error before a project is selected)
    'extra_project_ids' => ['browser_check', 'unknown'],

    'max_requests_per_minute' => 10,
    'max_requests_per_hour' => 50,
    
    // File size limits (in bytes)
    'max_counts_file_size' => 1048576,  // 1 MB
    'max_errors_file_size' => 5242880,  // 5 MB
    'max_error_entries' => 500,
    
    // Allowed origins (add your domains)
    'allowed_origins' => [
        'localhost',
        '127.0.0.1',
        'webinstaller.esp3d.io',
        // Add your domain here, e.g.:
        // 'yourdomain.com',
        // 'www.yourdomain.com',
    ],
    
    // Enable/disable security checks (set to false for debugging)
    'check_secret_key' => true,
    'check_rate_limit' => true,
    'check_origin' => true,
    'check_honeypot' => true,
];

// ============================================
// HEADERS
// ============================================
header('Content-Type: application/json');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: POST, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type');

// Handle preflight requests
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit;
}

// Only allow POST
if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['error' => 'Method not allowed']);
    exit;
}

// ============================================
// SECURITY FUNCTIONS
// ============================================

/**
 * Open a JSON data file and take an exclusive lock on it.
 * The file is created if it does not exist. The lock is held until
 * writeLockedJson() or releaseLockedJson() is called, so a concurrent
 * request waits instead of reading a value that is about to change.
 *
 * Returns ['fp' => resource, 'data' => array] or null on failure.
 * If the file holds text that is not valid JSON: with $resetInvalid the
 * data starts empty again; otherwise null is returned and the file is left
 * untouched (statistics are not overwritten with an empty set).
 */
function openLockedJson($file, $resetInvalid = false) {
    $fp = @fopen($file, 'c+');
    if ($fp === false) {
        error_log("ESP Flash Logger: cannot open " . basename($file));
        return null;
    }
    if (!flock($fp, LOCK_EX)) {
        error_log("ESP Flash Logger: cannot lock " . basename($file));
        fclose($fp);
        return null;
    }
    $raw = stream_get_contents($fp);
    $data = [];
    if ($raw !== false && trim($raw) !== '') {
        $data = json_decode($raw, true);
        if (!is_array($data) && $resetInvalid) {
            error_log("ESP Flash Logger: invalid JSON in " . basename($file) . ", reset");
            $data = [];
        } elseif (!is_array($data)) {
            error_log("ESP Flash Logger: invalid JSON in " . basename($file) . ", not overwritten");
            flock($fp, LOCK_UN);
            fclose($fp);
            return null;
        }
    }
    return ['fp' => $fp, 'data' => $data];
}

/**
 * Replace the content of a file opened by openLockedJson(), then unlock it.
 */
function writeLockedJson($handle, $data, $flags = 0) {
    $fp = $handle['fp'];
    $json = json_encode($data, $flags);
    $ok = $json !== false
        && ftruncate($fp, 0)
        && rewind($fp)
        && fwrite($fp, $json) === strlen($json)
        && fflush($fp);
    flock($fp, LOCK_UN);
    fclose($fp);
    return $ok;
}

/**
 * Unlock and close a file opened by openLockedJson() without changing it.
 */
function releaseLockedJson($handle) {
    flock($handle['fp'], LOCK_UN);
    fclose($handle['fp']);
}

/**
 * Project IDs that may be counted: the "id" of each project in config.json,
 * plus the fixed IDs in extra_project_ids.
 * Returns null if config.json cannot be read.
 */
function loadKnownProjectIds($config) {
    $raw = @file_get_contents($config['projects_file']);
    if ($raw === false) {
        error_log("ESP Flash Logger: cannot read " . basename($config['projects_file']));
        return null;
    }
    $projects = json_decode($raw, true);
    if (!is_array($projects) || !isset($projects['projects']) || !is_array($projects['projects'])) {
        error_log("ESP Flash Logger: no project list in " . basename($config['projects_file']));
        return null;
    }
    $ids = $config['extra_project_ids'];
    foreach ($projects['projects'] as $project) {
        if (is_array($project) && isset($project['id']) && is_string($project['id'])) {
            $ids[] = $project['id'];
        }
    }
    return $ids;
}

/**
 * Verify secret key file exists (sanity check)
 * This ensures the script is running on the legitimate server
 */
function verifySecretKey($config) {
    if (!$config['check_secret_key']) {
        return true;
    }
    
    $keyFile = $config['secret_key_file'];
    
    // Check if secret file exists and is readable
    if (!file_exists($keyFile) || !is_readable($keyFile)) {
        error_log("ESP Flash Logger: Secret key file not found or not readable");
        return false;
    }
    
    // Optionally verify content (must not be empty)
    $content = trim(file_get_contents($keyFile));
    if (empty($content)) {
        error_log("ESP Flash Logger: Secret key file is empty");
        return false;
    }
    
    return true;
}

/**
 * Rate limiting by IP address
 */
function checkRateLimit($config) {
    if (!$config['check_rate_limit']) {
        return true;
    }
    
    $ip = $_SERVER['REMOTE_ADDR'] ?? 'unknown';
    $ipHash = md5($ip); // Hash IP for privacy
    $now = time();
    
    // Load existing rate limits and keep the file locked until saved
    $handle = openLockedJson($config['rate_limit_file'], true);
    if ($handle === null) {
        // Cannot open or lock the rate limit file: same as before this
        // change, the request is not limited (the error is logged)
        return true;
    }
    $limits = $handle['data'];
    
    // Clean old entries (older than 1 hour)
    foreach ($limits as $hash => $data) {
        if ($now - ($data['first_request'] ?? 0) > 3600) {
            unset($limits[$hash]);
        }
    }
    
    // Initialize or update IP entry
    if (!isset($limits[$ipHash])) {
        $limits[$ipHash] = [
            'first_request' => $now,
            'minute_count' => 0,
            'minute_start' => $now,
            'hour_count' => 0,
        ];
    }
    
    $entry = &$limits[$ipHash];
    
    // Reset minute counter if minute passed
    if ($now - $entry['minute_start'] > 60) {
        $entry['minute_count'] = 0;
        $entry['minute_start'] = $now;
    }
    
    // Reset hour counter if hour passed
    if ($now - $entry['first_request'] > 3600) {
        $entry['hour_count'] = 0;
        $entry['first_request'] = $now;
    }
    
    // Check limits
    if ($entry['minute_count'] >= $config['max_requests_per_minute']) {
        error_log("ESP Flash Logger: Rate limit exceeded (minute) for IP hash: $ipHash");
        releaseLockedJson($handle);
        return false;
    }
    
    if ($entry['hour_count'] >= $config['max_requests_per_hour']) {
        error_log("ESP Flash Logger: Rate limit exceeded (hour) for IP hash: $ipHash");
        releaseLockedJson($handle);
        return false;
    }
    
    // Increment counters
    $entry['minute_count']++;
    $entry['hour_count']++;
    
    // Save rate limits (and unlock)
    unset($entry);
    writeLockedJson($handle, $limits);
    
    return true;
}

/**
 * Verify request origin
 */
function checkOrigin($config) {
    if (!$config['check_origin']) {
        return true;
    }
    
    // Check Referer header
    $referer = $_SERVER['HTTP_REFERER'] ?? '';
    $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
    
    $checkUrl = $referer ?: $origin;
    
    if (empty($checkUrl)) {
        // No Referer and no Origin: not sent by the installer page
        // (a browser fetch() POST always sends Origin), so reject it
        error_log("ESP Flash Logger: Request without Referer/Origin header rejected");
        return false;
    }
    
    $parsedUrl = parse_url($checkUrl);
    $host = $parsedUrl['host'] ?? '';
    
    foreach ($config['allowed_origins'] as $allowed) {
        if ($host === $allowed || str_ends_with($host, '.' . $allowed)) {
            return true;
        }
    }
    
    error_log("ESP Flash Logger: Invalid origin: $host");
    return false;
}

/**
 * Check for honeypot field (bots often fill hidden fields)
 */
function checkHoneypot($data, $config) {
    if (!$config['check_honeypot']) {
        return true;
    }
    
    // If honeypot field exists and is filled, it's likely a bot
    if (isset($data['website']) && !empty($data['website'])) {
        error_log("ESP Flash Logger: Honeypot triggered");
        return false;
    }
    
    if (isset($data['email']) && !empty($data['email'])) {
        error_log("ESP Flash Logger: Honeypot triggered");
        return false;
    }
    
    return true;
}

/**
 * Validate and sanitize input data
 */
function validateInput($data, $knownProjectIds) {
    // Required field: projectId (unique identifier)
    if (!isset($data['projectId']) || empty($data['projectId']) || !is_string($data['projectId'])) {
        return ['valid' => false, 'error' => 'Missing project ID'];
    }
    
    // Sanitize project ID (max 50 chars, alphanumeric + basic punctuation)
    $projectId = substr($data['projectId'], 0, 50);
    $projectId = preg_replace('/[^a-zA-Z0-9\-\_]/', '', $projectId);
    
    if (empty($projectId)) {
        return ['valid' => false, 'error' => 'Invalid project ID'];
    }

    // Only projects that exist in config.json (no fake projects)
    if (!in_array($projectId, $knownProjectIds, true)) {
        error_log("ESP Flash Logger: Unknown project ID rejected");
        return ['valid' => false, 'error' => 'Unknown project ID'];
    }
    
    // Optional project name for display (max 100 chars)
    $projectName = null;
    if (isset($data['projectName']) && !empty($data['projectName'])) {
        $projectName = substr($data['projectName'], 0, 100);
        $projectName = preg_replace('/[^a-zA-Z0-9\s\.\-\_\(\)\n]/', '', $projectName);
    }

    // Optional project version identifier
    $projectVersionId = null;
    if (isset($data['projectVersionId']) && !empty($data['projectVersionId'])) {
        $projectVersionId = substr((string)$data['projectVersionId'], 0, 50);
        $projectVersionId = preg_replace('/[^a-zA-Z0-9\-\_\.]/', '', $projectVersionId);
    }

    // Optional project version display string
    $projectVersion = null;
    if (isset($data['projectVersion']) && !empty($data['projectVersion'])) {
        $projectVersion = substr((string)$data['projectVersion'], 0, 50);
        $projectVersion = preg_replace('/[^a-zA-Z0-9\-\_\.\s]/', '', $projectVersion);
    }
    
    // Validate success field
    $success = isset($data['success']) ? (bool)$data['success'] : true;
    
    // Validate action field
    $action = isset($data['action']) ? substr($data['action'], 0, 50) : 'flash';
    $action = preg_replace('/[^a-zA-Z0-9\_]/', '', $action);
    
    // Sanitize error message if present
    $error = null;
    if (isset($data['error'])) {
        $error = substr($data['error'], 0, 500); // Max 500 chars
        $error = htmlspecialchars($error, ENT_QUOTES, 'UTF-8');
    }
    
    // Sanitize error category
    $errorCategory = null;
    $allowedCategories = ['user_cancel', 'port_busy', 'connection_timeout', 'download_failed', 'hardware_error', 'wrong_browser', 'flash_error', 'unknown'];
    if (isset($data['errorCategory']) && in_array($data['errorCategory'], $allowedCategories)) {
        $errorCategory = $data['errorCategory'];
    }
    
    // Sanitize context if present
    $context = null;
    if (isset($data['context']) && is_array($data['context'])) {
        $context = [
            'browser' => isset($data['context']['browser']) ? array_map(function($v) {
                return substr(htmlspecialchars((string)$v, ENT_QUOTES, 'UTF-8'), 0, 50);
            }, array_slice($data['context']['browser'], 0, 5)) : null,
            'stage' => isset($data['context']['stage']) ? substr(preg_replace('/[^a-zA-Z0-9\_]/', '', $data['context']['stage']), 0, 30) : null,
        ];
    }
    
    // Sanitize baudrate if present
    $baudrate = null;
    if (isset($data['baudrate']) && is_numeric($data['baudrate'])) {
        $baudrate = (int)$data['baudrate'];
        if ($baudrate <= 0) {
            $baudrate = null;
        }
    }
    
    return [
        'valid' => true,
        'data' => [
            'projectId' => $projectId,
            'projectName' => $projectName,
            'projectVersionId' => $projectVersionId,
            'projectVersion' => $projectVersion,
            'success' => $success,
            'action' => $action,
            'error' => $error,
            'errorCategory' => $errorCategory,
            'context' => $context,
            'baudrate' => $baudrate,
            'timestamp' => date('c'),
        ]
    ];
}

/**
 * Check file size before writing
 */
function checkFileSize($file, $maxSize) {
    if (!file_exists($file)) {
        return true;
    }
    
    return filesize($file) < $maxSize;
}

/**
 * Infer legacy version for entries that predate version tracking.
 * These historical logs belong to a12 in this repository.
 */
function inferLegacyVersion($projectId) {
    $legacyMap = [
        'btpendantfluidnc8bt' => '2.0.0a12',
        'btpendantfluidnc8wifi' => '2.0.0a12',
        'btpendantfluidnc4bt' => '2.0.0a12',
        'btpendantfluidnc4wifi' => '2.0.0a12'
    ];
    return $legacyMap[$projectId] ?? null;
}

// ============================================
// MAIN LOGIC
// ============================================

// 1. Verify secret key (sanity check)
if (!verifySecretKey($config)) {
    http_response_code(503);
    echo json_encode(['error' => 'Service unavailable']);
    exit;
}

// 2. Check rate limit
if (!checkRateLimit($config)) {
    http_response_code(429);
    echo json_encode(['error' => 'Too many requests']);
    exit;
}

// 3. Get and parse POST data
$rawData = file_get_contents('php://input');

// Check raw input size (max 10KB)
if (strlen($rawData) > 10240) {
    http_response_code(413);
    echo json_encode(['error' => 'Payload too large']);
    exit;
}

$data = json_decode($rawData, true);

if (!$data) {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid JSON']);
    exit;
}

// 4. Check honeypot
if (!checkHoneypot($data, $config)) {
    // Silently accept but don't process (confuse bots)
    http_response_code(200);
    echo json_encode(['success' => true]);
    exit;
}

// 5. Check origin
if (!checkOrigin($config)) {
    http_response_code(403);
    echo json_encode(['error' => 'Forbidden']);
    exit;
}

// 6. Validate input (project ID must exist in config.json)
$knownProjectIds = loadKnownProjectIds($config);
if ($knownProjectIds === null) {
    http_response_code(503);
    echo json_encode(['error' => 'Service unavailable']);
    exit;
}
$validation = validateInput($data, $knownProjectIds);
if (!$validation['valid']) {
    http_response_code(400);
    echo json_encode(['error' => $validation['error']]);
    exit;
}

$cleanData = $validation['data'];

// 7. Check file sizes before writing
if (!checkFileSize($config['counts_file'], $config['max_counts_file_size'])) {
    error_log("ESP Flash Logger: Counts file size limit reached");
    http_response_code(507);
    echo json_encode(['error' => 'Storage limit reached']);
    exit;
}

if (!checkFileSize($config['errors_file'], $config['max_errors_file_size'])) {
    error_log("ESP Flash Logger: Errors file size limit reached");
    // Don't fail, just skip error logging
}

// ============================================
// UPDATE COUNTS
// ============================================
// Open and lock: the read, the change and the write happen under one lock
$countsHandle = openLockedJson($config['counts_file']);
if ($countsHandle === null) {
    http_response_code(500);
    echo json_encode(['error' => 'Failed to save']);
    exit;
}
$counts = $countsHandle['data'];

$projectId = $cleanData['projectId'];
$projectName = $cleanData['projectName'];
$projectVersionId = $cleanData['projectVersionId'] ?: ($cleanData['projectVersion'] ?: null);
$projectVersion = $cleanData['projectVersion'] ?: $cleanData['projectVersionId'];

if (!isset($counts[$projectId])) {
    $counts[$projectId] = [
        'name' => $projectName,
        'total' => 0,
        'success' => 0,
        'failed' => 0
    ];
} else if ($projectName && $counts[$projectId]['name'] !== $projectName) {
    // Update name if it changed
    $counts[$projectId]['name'] = $projectName;
}

// Migrate legacy project-level counters to version-level counters once.
if (!isset($counts[$projectId]['versions']) || !is_array($counts[$projectId]['versions']) || count($counts[$projectId]['versions']) === 0) {
    $legacyVersion = inferLegacyVersion($projectId);
    if ($legacyVersion) {
        $counts[$projectId]['versions'] = [
            $legacyVersion => [
                'version' => $legacyVersion,
                'total' => $counts[$projectId]['total'] ?? 0,
                'success' => $counts[$projectId]['success'] ?? 0,
                'failed' => $counts[$projectId]['failed'] ?? 0
            ]
        ];
    }
}

$counts[$projectId]['total']++;
if ($cleanData['success']) {
    $counts[$projectId]['success']++;
} else {
    $counts[$projectId]['failed']++;
}

// Track per-baudrate counters
$baudrate = $cleanData['baudrate'] ?? null;
if ($baudrate) {
    if (!isset($counts[$projectId]['baudrates']) || !is_array($counts[$projectId]['baudrates'])) {
        $counts[$projectId]['baudrates'] = [];
    }
    if (!isset($counts[$projectId]['baudrates'][$baudrate])) {
        $counts[$projectId]['baudrates'][$baudrate] = [
            'success' => 0,
            'failed' => 0
        ];
    }
    if ($cleanData['success']) {
        $counts[$projectId]['baudrates'][$baudrate]['success']++;
    } else {
        $counts[$projectId]['baudrates'][$baudrate]['failed']++;
    }
}

// Track per-version counters when version is provided
if ($projectVersionId) {
    if (!isset($counts[$projectId]['versions']) || !is_array($counts[$projectId]['versions'])) {
        $counts[$projectId]['versions'] = [];
    }
    if (!isset($counts[$projectId]['versions'][$projectVersionId])) {
        $counts[$projectId]['versions'][$projectVersionId] = [
            'version' => $projectVersion ?: $projectVersionId,
            'total' => 0,
            'success' => 0,
            'failed' => 0
        ];
    } else if ($projectVersion && ($counts[$projectId]['versions'][$projectVersionId]['version'] ?? '') !== $projectVersion) {
        $counts[$projectId]['versions'][$projectVersionId]['version'] = $projectVersion;
    }

    $counts[$projectId]['versions'][$projectVersionId]['total']++;
    if ($cleanData['success']) {
        $counts[$projectId]['versions'][$projectVersionId]['success']++;
    } else {
        $counts[$projectId]['versions'][$projectVersionId]['failed']++;
    }
    
    // Track per-baudrate counters within version
    if ($baudrate) {
        if (!isset($counts[$projectId]['versions'][$projectVersionId]['baudrates']) || !is_array($counts[$projectId]['versions'][$projectVersionId]['baudrates'])) {
            $counts[$projectId]['versions'][$projectVersionId]['baudrates'] = [];
        }
        if (!isset($counts[$projectId]['versions'][$projectVersionId]['baudrates'][$baudrate])) {
            $counts[$projectId]['versions'][$projectVersionId]['baudrates'][$baudrate] = [
                'success' => 0,
                'failed' => 0
            ];
        }
        if ($cleanData['success']) {
            $counts[$projectId]['versions'][$projectVersionId]['baudrates'][$baudrate]['success']++;
        } else {
            $counts[$projectId]['versions'][$projectVersionId]['baudrates'][$baudrate]['failed']++;
        }
    }
}

$countResult = writeLockedJson($countsHandle, $counts, JSON_PRETTY_PRINT);

// ============================================
// LOG ERRORS (if applicable)
// ============================================
$errorsHandle = null;
if (!$cleanData['success'] && $cleanData['error'] && checkFileSize($config['errors_file'], $config['max_errors_file_size'])) {
    // Open and lock: the read, the change and the write happen under one lock
    $errorsHandle = openLockedJson($config['errors_file']);
}
if ($errorsHandle !== null) {
    $errors = $errorsHandle['data'];
    
    if (!isset($errors['entries'])) {
        $errors = [
            'lastUpdated' => date('c'),
            'totalErrors' => 0,
            'categoryCounts' => [],
            'entries' => []
        ];
    }

    // Migrate legacy error entries once by inferring a12 version.
    foreach ($errors['entries'] as &$legacyEntry) {
        if (empty($legacyEntry['projectVersionId'])) {
            $legacyProjectId = $legacyEntry['projectId'] ?? ($legacyEntry['project'] ?? null);
            $legacyVersion = $legacyProjectId ? inferLegacyVersion($legacyProjectId) : null;
            if ($legacyVersion) {
                $legacyEntry['projectVersionId'] = $legacyVersion;
                $legacyEntry['projectVersion'] = $legacyVersion;
            }
        }
    }
    unset($legacyEntry);
    
    $errorEntry = [
        'id' => uniqid('err_'),
        'timestamp' => $cleanData['timestamp'],
        'projectId' => $cleanData['projectId'],
        'projectName' => $cleanData['projectName'],
        'projectVersionId' => $cleanData['projectVersionId'],
        'projectVersion' => $cleanData['projectVersion'],
        'action' => $cleanData['action'],
        'error' => $cleanData['error'],
        'category' => $cleanData['errorCategory'] ?? 'unknown',
        'baudrate' => $cleanData['baudrate'] ?? null
    ];
    
    if ($cleanData['context']) {
        $errorEntry['context'] = $cleanData['context'];
    }
    
    array_unshift($errors['entries'], $errorEntry);
    
    // Keep only max entries
    if (count($errors['entries']) > $config['max_error_entries']) {
        $errors['entries'] = array_slice($errors['entries'], 0, $config['max_error_entries']);
    }
    
    $category = $errorEntry['category'];
    if (!isset($errors['categoryCounts'][$category])) {
        $errors['categoryCounts'][$category] = 0;
    }
    $errors['categoryCounts'][$category]++;
    
    $errors['lastUpdated'] = date('c');
    $errors['totalErrors']++;
    
    if (!writeLockedJson($errorsHandle, $errors, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE)) {
        error_log("ESP Flash Logger: Failed to save error entry");
    }
}

// ============================================
// RESPONSE
// ============================================
if (!$countResult) {
    http_response_code(500);
    echo json_encode(['error' => 'Failed to save']);
    exit;
}

http_response_code(200);
echo json_encode([
    'success' => true,
    'counts' => $counts[$projectId]
]);
