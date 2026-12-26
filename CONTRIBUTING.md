# Help to improve My Network

You don't need to know programming. The most useful help is to try the app on your equipment and tell what happened.

## What needs testing most

These parts were tested with simulated equipment only:

- Managed switches of any brand, with SNMP or with their web page
- Full access to the settings of Cudy, Netlink and OpenWrt routers
- Logins of TP-Link, ASUS and FRITZ!Box routers
- Two homes on one page through Tailscale
- Proxmox, Tailscale, Pi-hole and AdGuard Home with a key

Try changes to a router or switch only while you are at home and can reach it with a cable.

## How to tell us

- **It works, or it does not:** open an [issue](https://github.com/shanadoor1108/my-network/issues/new/choose) and choose **Router or switch report**.
- **An idea or a question:** use [Discussions](https://github.com/shanadoor1108/my-network/discussions).

## Change the code

The app has no extra packages. `my_network/server.js` is the program and `my_network/index.html` is the page. To try a change, run `node server.js` in that folder and open `http://localhost:3001`. Please open an issue first for bigger changes.
## Before you post anything

Remove passwords, your public IP address, serial numbers, MAC addresses and Wi-Fi names from texts and pictures. Never post a backup file or a saved router page without checking it first.