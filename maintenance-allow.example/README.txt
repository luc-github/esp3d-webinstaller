Template for the maintenance allow-list (see README.md, "Maintenance mode").

On the server, create a folder named "maintenance-allow" ONE LEVEL ABOVE the
document root (next to "secret_files/"), not inside it. Inside it, create one
EMPTY file per address that must still see the site during maintenance. The
file name is the address exactly as Apache sees it in REMOTE_ADDR, for example:

    maintenance-allow/192.0.2.10                 (IPv4)
    maintenance-allow/2001:db8::1                (IPv6, compressed form)

192.0.2.10 and 2001:db8::1 are documentation addresses, not real ones.
Folder permissions: 711 (the web server must be able to look up a file in it,
not list it). The real "maintenance-allow/" folder is ignored by git.
