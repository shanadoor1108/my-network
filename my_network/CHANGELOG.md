# Changelog

## 0.13.0

- **Automatic login for Netlink:** save the password once, and the app fills in the password and the code when the router ends the login. Off until you turn it on. It stops after 2 refused tries
- **DNS for Netlink:** choose the DNS servers, and add or remove Dynamic DNS names
- **Fixed addresses and new port forwards** for Netlink
- **Wi-Fi password** for Netlink
- **Block a device by its address, or a website,** with the Netlink router's own lists
- **Restart by itself:** see whether your Netlink restarts every day, and turn that on or off
- **New safety warning** when a port forward opens the router's own login page to the internet
- **Fixed:** the full access window could turn off the Wi-Fi that My Network itself uses. It now refuses
- **Fixed:** the port at the device and the protocol were missing in the list of Netlink port forwards
- **Fixed:** the login card was too wide on phones

Good to know: the new Netlink functions follow the pages of a real router, but changing settings and the automatic login were tested with a simulated router only. Please [tell us](https://github.com/shanadoor1108/my-network/issues) how they work for you.

## 0.12.0

- **Works with Wall Panel Designer:** if you use the integration [Wall Panel Designer](https://github.com/shanadoor1108/wall-panel-designer) 0.7.0 or newer, its network page fills by itself with your routers, sockets, devices and speed. The list goes only to your own Home Assistant, and holds no passwords

## 0.11.0

- **Alert when a cable is unplugged:** within seconds, with the name of the socket. For Netlink and OpenWrt routers, TP-Link models that show their sockets, managed switches, and the computer the app runs on. A loose cable gives one clear alert instead of many
- **Managed switches** of any brand with SNMP, and many small web-managed switches without it: every socket with its lights, cable speed, VLAN and devices
- **Control a switch:** sockets on and off, VLANs, and traffic limits where the switch allows it. Off until you turn it on, and the sockets that lead to your router or to this app are protected
- **All homes on one page:** see a second home through Tailscale, with its speed, routers, sockets and alerts. Encrypted, and only for viewing
- **Full access for Cudy:** Wi-Fi name, password and channel, guest Wi-Fi, port forwards, fixed addresses, DNS, UPnP and firewall
- **Full access for Netlink:** Wi-Fi name and channel, firewall, attack protection and UPnP. You can also close remote access and remove port forwards
- **New logo**

Good to know: managed switches, full access for Cudy and Netlink, and the page with all homes were tested with simulated equipment only. Please [tell us](https://github.com/shanadoor1108/my-network/issues) how they work for you.

## 0.10.0

- **New menu at the top** with symbols and animations. **Stop animations** turns all movement off, and they now also work when Windows has its own animations turned off
- **Servers page:** Home Assistant, Proxmox, Tailscale, VPN connections, Pi-hole or AdGuard Home, and VLANs, each with its own lights. They also show on the dashboard, and you can turn each one off
- **Network scanner** under **Speed test:** every device on your home network with its maker and open services, and what changed since the last scan
- **Tools:** ping, route, DNS check, and wake a computer
- **Full access for OpenWrt:** change Wi-Fi name, password and channel, guest Wi-Fi, port forwards, fixed addresses, DNS and firewall rules. It is off until you turn it on
- **New alerts:** Proxmox, a virtual server or the ad blocker stops answering, storage is nearly full, or two devices use the same address
- **Open router page** button for every router

Good to know: the scanner and the tools were tested on a real network from Windows. Proxmox, Tailscale, Pi-hole and AdGuard Home with a key, and full access for OpenWrt, were tested with simulated equipment only. Please [tell us](https://github.com/shanadoor1108/my-network/issues) how they work for you.

## 0.9.2

- **Log in to TP-Link Archer, Mercusys, ASUS and FRITZ!Box** with the router's own username and password. You get Wi-Fi names, devices on cable and on Wi-Fi, router health, restart and Wi-Fi on and off
- **Edit dashboard:** choose what the dashboard shows and in which order. The device list is off at first and stays on its own page
- **Connections and router health** are now together in one card
- **Wi-Fi names** with the Wi-Fi symbol for each router
- **Netlink:** devices on a cable now show as **Wired**

The TP-Link, Mercusys, ASUS and FRITZ!Box logins are new. They were tested with simulated routers only, so some models may not work yet. If yours doesn't, use the type **Any brand, without a password** and [tell us the model](https://github.com/shanadoor1108/my-network/issues).

## 0.9.1

- **Three lights on everything that is connected:** green for connected, blue for download and orange for upload
- **Netlink:** the blue and orange lights of each Wi-Fi device now blink with its real activity, and the lines in Data flow move with it

## 0.9.0

- **Block any device** from the panel, now or every night: on Netlink, on OpenWrt, on Cudy, and on other brands through their Home Assistant integration
- **Real sockets** of each router in the network center, with two blinking lights, cable speed and data
- **Red fibre light** for Netlink: it blinks while the fibre is connected
- **Netlink controls:** Wi-Fi on and off for each band, with a timer, and restart
- New **Security** page: risky router settings, new and blocked devices, open services at home, and who came and left
- **Alerts** when safety settings on a router change. You can also turn on alerts for cameras that go offline and for unusual uploads
- **Who is home** for your Home Assistant automations
- A list of what to add for the controls of **other brands**, such as TP-Link, ASUS, FRITZ!Box and Netgear
