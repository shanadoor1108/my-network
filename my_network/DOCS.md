# My Network

[Full guide with pictures](https://github.com/shanadoor1108/my-network)

## First steps

1. Open **My Network** in the side menu and choose **Add router**.
2. Choose **Find my router**. It fills in the type, name and address. You can also enter them by hand.
3. Choose **Add router**.
4. For the types with a login, enter the router's own username and password on the **Dashboard**. For a Netlink router, also type the code shown there, or turn on [automatic login](#the-netlink-code).

## Types of router

- **Any brand, without a password:** connected devices, new-device alerts and internet status. If UPnP is on in the router, also total speed and data. Data per device is not available.
- **TP-Link Archer or Mercusys, ASUS, FRITZ!Box** with login: Wi-Fi names, devices on cable and on Wi-Fi, router health, Wi-Fi on and off, and restart. TP-Link and FRITZ!Box can also block devices. New: tested with simulated routers only.
- **Cudy** on its original firmware (tested on a WR3000 V1.0): everything, including data per device.
- **OpenWrt** with the LuCI web page (tested with 24.10): everything, including data per device.
- **Netlink fibre router** (made for the XPON+2GE+1POTS+2WIFI model): fibre signal, total speed and data, each LAN port, devices with their Wi-Fi signal, Wi-Fi on and off, restart, blocking devices, and automatic login. With full access also DNS, Dynamic DNS, fixed addresses, port forwards, Wi-Fi name and password, and blocking websites. Data per device is not available.

Except for Cudy and OpenWrt, the app must be on the same network as the router (the first three numbers of the address must match).

## TP-Link, ASUS and FRITZ!Box login

- **TP-Link** allows only one person at a time. When you open the router's own page, the app logs out and tries again after 5 minutes. Models that work only with the TP-Link app or only with https are not supported.
- **ASUS:** if its page asks for a code, log in there once first.
- **FRITZ!Box:** allow access for apps under **Home Network > Network > Network Settings**, and use a user that may change settings.

If your model does not work, remove the router and add it as **Any brand, without a password**.

## Edit the dashboard

Choose **Edit dashboard** at the top of the Dashboard to choose what it shows and in which order. The choice is kept in this browser.

## Servers page

It shows Home Assistant, Proxmox, Tailscale, VPN connections, Pi-hole or AdGuard Home, and VLANs. If Home Assistant already has the integration, the card shows by itself. A key gives more details.

**Proxmox**

1. In Proxmox, open **Datacenter > Permissions > API Tokens** and choose **Add**. Pick a user and name the token `mynetwork`.
2. Copy the token ID and the secret. The secret is shown only once.
3. Open **Permissions** and choose **Add > API Token Permission**. Use the path `/`, your token and the role **PVEAuditor**. This role can only look.
4. In My Network, open **Servers**, choose **Connect** on the Proxmox card, and enter the address, token ID and secret.

**Tailscale**

1. In the Tailscale admin console, open **Settings > Trust credentials** and make an OAuth client.
2. Give it only **Devices > Core > Read**.
3. In My Network, open **Servers**, choose **Connect** on the Tailscale card, and enter the client ID and secret.

A normal API key works too: leave the client ID empty. It stops after 90 days at the latest.

**Pi-hole or AdGuard Home**

Open **Servers** and choose **Connect** on the ad blocker card. Enter the address of Pi-hole 6 or AdGuard Home and its password. AdGuard Home also needs the username. If your Pi-hole asks for a second code, use an app password.

## Full access

Turn on **Full access** for the router on the **Controls** page, then choose **Open settings**. It is off at first.

| You can change | OpenWrt | Cudy | Netlink |
|---|---|---|---|
| Wi-Fi name | Yes | Yes | Yes |
| Wi-Fi password | Yes | Yes | Yes |
| Wi-Fi channel | Yes | Yes | Yes |
| Guest Wi-Fi | Yes | Yes | No |
| Port forwards | Yes | Yes | Yes |
| Fixed addresses | Yes | Yes | Yes, up to 10 |
| DNS servers | Yes | Yes | Yes |
| Dynamic DNS | On its own page | On its own page | Yes |
| Block a device by its address, or a website | On its own page | On its own page | Yes |
| Restart by itself every day | On its own page | On its own page | Yes |
| Firewall | Rules on or off | Firewall, attack protection, ping | Level, attack protection |
| UPnP | On its own page | Yes | Yes |
| Remote access and DMZ | On its own page | On its own page | Turn off only |

Before each change the app shows the old and the new value and asks you. The last changes are listed, most of them with a **Put back** button. A Wi-Fi password can't be put back, so write it down.

- **OpenWrt** puts the old setting back by itself after a minute if it can't be reached after a change.
- **Cudy and Netlink** don't do that. The app reads the setting again after each change and tells you if it did not work. Change Wi-Fi settings while your computer is on a cable, if you can.
- **Netlink blocking:** blocking by address stops the internet of that device, but it stays on your home network. Give the device a fixed address too, or it can get around the block with another one. Website blocking is for every device at home. Secure websites (https) may still open, so try it.
- **Netlink white lists** are never used or turned on, because they block everything that is not on them.

## Cable alerts

You get an alert within seconds when a LAN cable is unplugged, and when it is back. To turn it off for some sockets, open **Security** and look under **Watch for me**. A Cudy with its original firmware doesn't tell which socket has a cable. A managed switch behind it does.

## Managed switches

**Add a switch**

1. Give the switch a fixed address and find it, for example `192.168.1.2`.
2. In My Network, open **Network center > Switches** and choose how to read it:
   - **SNMP** works with most brands. On the switch's own page, turn on SNMP version 2c, choose your own community names instead of `public` and `private`, and allow only the address of the computer My Network runs on.
   - **Its web page** is for small, simple web-managed switches without SNMP. Enter the username and password of the switch. The app first checks whether it knows the page.
3. Choose **Add switch**.

| | With SNMP | With its web page |
|---|---|---|
| Sockets, cable speed, devices on each socket | Yes | Yes |
| Speed of the traffic | Yes | Only if the switch counts bytes. Otherwise the lights show how busy each socket is |
| VLANs | Yes, if the switch shares them | Yes |
| Turn a socket on or off | With a write community | Yes |
| Change VLANs | With a write community | Yes, on known pages |
| Traffic limits | No, set them on the switch's own page | Yes |

**Allow changes** is off at first. When it is on, click a socket for its controls. The app finds the sockets that lead to your router and to itself, and doesn't let you turn them off. If it can't tell which ones they are, it says so before a change.

Devices in different VLANs can't reach each other. Your router must also know the VLAN, or its devices have no internet.

An unmanaged switch has no settings and can't be read by any app. You can still draw it on the **Data flow** page.

## All homes

**Before you start:** install My Network 0.11.0 or newer and [Tailscale](https://tailscale.com) in both homes, with the same Tailscale account.

1. In the **other home**, open **Dashboard > All homes**. Under **Share this home**, tick **Let my other home see this home** and choose **Save**.
2. Copy the **Tailscale address** (it starts with 100) and the **key** you see there.
3. In the home where you want to see both, open **Dashboard > All homes**, enter the address and key under **Add your other home**, and choose **Add home**.

If My Network runs in Home Assistant in the home where you want to **see both**, turn off **Userspace networking** in the configuration of the Tailscale app there and restart it. Otherwise it can't reach the other home. On Windows this is not needed.

The other home sends only a summary: speed, routers, sockets, number of devices and alert titles. It is encrypted with the key. Logins and device addresses are never sent, and nothing can be changed from outside. You get an alert when the other home stops answering or has no internet.

## Network scanner and tools

Both are under **Speed test**. The scanner looks only at your own home network and shows each device with its maker and open services, and what changed since the last scan. **Tools** has ping, route, DNS check, and wake a computer.

## The Netlink code

The router asks for a code at each login. Enter the username and password once. After that they are filled in, and you type only the code. The app stays logged in until the router ends the login, for example after a restart. You then get an alert. Set up phone alerts below to get it on your phone.

**Automatic login (off at first):** tick **Save the password** and **Log in again by itself**. The app then fills in the saved password and the code whenever the router ends the login. It stops after 2 refused tries and sends you an alert, so the router does not get locked. Use it only for your own router.

## Routers as devices in Home Assistant

The sensors of My Network work without any setup. If you also want each router as its own device:

1. Install the **Mosquitto broker** app and add the **MQTT** integration in Home Assistant.
2. In My Network, open **Routers** and turn on **Show routers as devices**.
3. In Home Assistant, go to **Settings > Devices & services > MQTT**. Each router is listed there with its speed, devices and, for Netlink, its fibre values.

Turning it off, or removing a router, also removes the device.

## Dashboard card

On the **Routers** page, choose **Show card**, then **Copy**. In Home Assistant, open your dashboard and choose **Edit**, **Add card**, then **Manual**, and paste the text.

## Fibre signal

For Netlink, the **Dashboard** shows the fibre signal and a graph of the last 7 days. Closer to 0 is stronger. Below -25 dBm is weak, and below -27 dBm the internet can become slow or stop. You get an alert when it gets weak.

## Block a device

Open a device and choose **Block internet**, or use the **Security** page. It has no internet until you unblock it. The app refuses to block your routers and the computer it runs on.

| Router | What it needs |
|---|---|
| **Netlink** | The router's own block list turned on once, see below |
| **OpenWrt** | Nothing, if it is the router that connects you to the internet. The app adds one firewall rule for each blocked device and removes it when you unblock |
| **Cudy** | The Cudy Router integration in Home Assistant, with client controls turned on in its options |
| **TP-Link, Mercusys** with login | Access Control turned on in blacklist mode on the router's own page |
| **FRITZ!Box** with login | A FRITZ!Box user that may change settings |
| **TP-Link, Mercusys** without login | The TP-Link Router integration from HACS, Access Control in blacklist mode on the router, and the **Blocked** switch of the device enabled |
| **FRITZ!Box** without login, **Netgear** | Their Home Assistant integration, with the internet switch of the device enabled |

The app never turns on the Netlink's block list by itself. Turn it on once:

1. While you are at home, open `http://192.168.1.1/secu_macfilter_src.asp` with your router's address and log in.
2. At **MAC Filtering**, choose **Enable**, and check that the mode is **BlackList**.
3. Never apply an empty **Whitelist**. The router then locks everybody out until a factory reset.

A phone or tablet can come back under another address when its private Wi-Fi address changes.

## Netlink controls

On the **Controls** page you can restart the router and turn each Wi-Fi band on or off. After a restart, type the code again, or use automatic login. If you turn Wi-Fi off for some time, it comes back by itself only while the login to the router is still open.

## Security page

It shows what looks risky on your routers, new devices, blocked devices, and who came and left in the last 24 hours. **Check now** looks for Telnet, FTP, Remote Desktop and screen sharing on your own devices. It is a quick look, not a full security test. The app changes none of these settings by itself. It also has the settings for alerts about cables, cameras and uploads.

## Who is home

Open the device of a person, usually a phone, and turn on **Show in Home Assistant if it is home or away**. You get a `device_tracker.my_network_...` that you can use in automations. It says away after 10 minutes without a sign of the device.

## Controls for other routers

| Brand | Integration in Home Assistant |
|---|---|
| TP-Link, Mercusys | TP-Link Router, from HACS |
| TP-Link Deco | TP-Link Deco, from HACS |
| ASUS | AsusRouter, from HACS |
| FRITZ!Box | AVM FRITZ!Box Tools |
| Netgear | NETGEAR |
| UniFi | UniFi Network |
| Huawei 4G/5G | Huawei LTE |
| MikroTik | Mikrotik Router, from HACS |
| Xiaomi | Xiaomi MiWiFi, from HACS |


If Home Assistant has an integration for your router, its restart button and switches appear on the **Controls** page. If they don't, choose its device on the **Routers** page.

## Restart when the internet is down

On the **Automation** page, choose the router that is connected to the internet, and after how many minutes it restarts. It is off at first. It restarts at most twice a day and once an hour. The router needs a restart control: OpenWrt and Netlink have one, and so do TP-Link, ASUS and FRITZ!Box with login. Other routers get it from their Home Assistant integration.

## Monthly data

On the **Statistics** page, enter your limit in GB and the day your month starts. You get an alert at 80% and at 100%. Only data used while the app was running can be counted.

## Cudy controls

Reading a Cudy and full access to its settings work by themselves. Its switches (Wi-Fi, LED, restart and more) come from the **Cudy Router** integration in HACS, version 1.3.51 or newer. To block the internet of single devices, turn on client controls in that integration's options.

## Phone alerts

On the **Configuration** tab, enter your phone's notify name in `notify_service`, for example `mobile_app_my_phone`. Then restart the app.

## Daily summary

On the **Alerts** page, turn on **Daily summary at**, choose a time and choose **Save**. It tells the data used, the top devices, new devices and internet outages.

## Settings on the Configuration tab

| Setting | Meaning |
|---|---|
| `cudy_...`, `openwrt_...` | Optional. Routers can also be added in the panel |
| `notify_new_devices` | Alert when a new device joins |
| `notify_problems` | Alert when the internet, a router or a watched device goes down, and for security alerts |
| `notify_service` | The phone that gets the alerts |

## Show it on a wall panel

If you use the integration **Wall Panel Designer** 0.7.0 or newer, this app sends it the list of routers, sockets and devices every 30 seconds. There is nothing to set up. The list stays in your own Home Assistant and holds no passwords. Without the integration nothing is sent.

## Privacy

Router passwords are stored in this app's private data folder in Home Assistant, and are part of Home Assistant backups. The app contacts the internet only to check the connection (1.1.1.1 and 8.8.8.8), and for the speed test and your public IP (Cloudflare). If you connect Tailscale, it also asks Tailscale for your device list. **Tools** contacts the address you enter. Keys are stored like router passwords and are sent only to their own service. Before you share a screenshot, choose **Hide details** at the top. Group names stay visible. A nightly speed test is on at first. You can turn it off on the **Speed test** page.

## Before you update or remove it

Updates keep your data. Removing the app can delete it, so first use **Save backup** on the **Routers** page. The backup does not contain passwords.
