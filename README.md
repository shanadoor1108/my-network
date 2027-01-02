<img src="images/logo.png" alt="My Network logo" width="110">

# My Network

Your whole home network in one panel, with **any router**. See every device, router and switch with live blinking lights, get an alert when something goes wrong, and control it from one place. It runs in **Home Assistant** or on a **Windows** computer.

[![Add to Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fshanadoor1108%2Fmy-network)

![Dashboard with the network center, connections, router health and live speed](images/dashboard.png)

*All pictures on this page show example devices and example numbers.*

**On this page:** [What is new](#what-is-new) · [What is in the app](#what-is-in-the-app) · [What you can use it for](#what-you-can-use-it-for) · [Which routers work](#which-routers-work) · [Integrations](#which-integration-your-router-needs) · [Managed switches](#managed-switches) · [All homes](#all-homes) · [What you need](#what-you-need) · [Install](#install) · [First setup](#first-setup) · [The pages](#the-pages) · [Common jobs](#common-jobs-step-by-step) · [Phone alerts](#phone-alerts) · [Sensors](#sensors-for-home-assistant) · [Updates](#updates) · [Privacy](#privacy-and-safety) · [Problems and answers](#problems-and-answers)

## What is new

**Version 0.13.0**

- **[Automatic login for Netlink](#netlink-the-code)**: save the password once, and the app types the code for you. Off until you turn it on.
- **[Full access for Netlink](#full-access)** now covers DNS, Dynamic DNS, fixed addresses, new port forwards, the Wi-Fi password, blocking a device or a website, and the daily restart.

**Version 0.12.0**

![A managed switch with its sockets, lights, VLANs and devices](images/switches.png)

- **[Alert when a cable is unplugged](#cable-alerts)**, within seconds and with the name of the socket.
- **[Managed switches](#managed-switches)** of any brand with SNMP, and many small web-managed ones: sockets, VLANs and traffic limits.
- **[All homes on one page](#all-homes)** through Tailscale.
- **[Full access](#full-access)** now also for Cudy and Netlink.
- **New logo.**

**Version 0.10.0**

- **[Servers page](#servers):** Home Assistant, Proxmox, Tailscale, VPN, Pi-hole or AdGuard Home, and VLANs.
- **[Network scanner](#network-scanner)** and **[Tools](#tools)**.
- **Full access for OpenWrt**, and a new menu at the top.

Older versions are in the [list of changes](my_network/CHANGELOG.md).

## What is in the app

| Page | What you get |
|---|---|
| **[Dashboard](#dashboard)** | Everything important on one page. You choose what it shows |
| **[All homes](#all-homes)** | This home and your other homes next to each other |
| **[Network center](#network-center)** | Each router with its sockets and devices, and their blinking lights |
| **[Switches](#managed-switches)** | Every socket of your managed switches, VLANs and traffic limits |
| **[Data flow](#data-flow)** | How data moves from the internet to each device, most used first |
| **[Devices](#devices)** | All devices with names, groups, limits and blocking |
| **[Wi-Fi](#wi-fi)** | Wi-Fi networks, a timer to turn them off, and devices with a weak signal |
| **[Servers](#servers)** | Home Assistant, Proxmox, Tailscale, VPN, Pi-hole or AdGuard Home, VLANs |
| **[Controls](#controls)** | Restart, Wi-Fi and other switches, and [full access](#full-access) to router settings |
| **[Automation](#automation)** | Things that happen at a set time, or when the internet is down |
| **[Security](#security)** | Risky settings, blocked devices, open services, cable and camera alerts |
| **[Statistics](#statistics)** | Data used by day, by device and this month, with your own limit |
| **[Speed test](#speed-test)** | Internet speed, response time and outages |
| **[Network scanner](#network-scanner)** | Every device with its maker and open services, and what changed |
| **[Tools](#tools)** | Ping, route, DNS check and wake a computer |
| **[Alerts](#alerts)** | Everything that happened, also on your phone |
| **[Routers](#first-setup)** | Add or remove routers, backup, and a ready-made dashboard card |

## What you can use it for

- See everything that is connected to your home network.
- Find out which device is using all the internet (Cudy and OpenWrt).
- Get an alert when a new device joins your network.
- Get an alert when the internet, a router or a camera goes offline, or when someone pulls out a LAN cable.
- Put cameras or guests in their own VLAN on a managed switch.
- See a second home, for example your parents' or a holiday home, on the same page.
- Restart a router every week at a time you choose, or when the internet stays down.
- Get an alert before you reach your monthly data limit.
- Get a short summary on your phone every evening.
- See whether your fibre signal is getting weaker (Netlink).
- Turn Wi-Fi off at night and on again in the morning.
- Block the internet for a device, now or every night.
- Block a website for everyone at home (Netlink).
- Give a device a fixed address, choose your DNS servers or open a port, without the router's own page (Cudy, OpenWrt and Netlink).
- Stay logged in to a Netlink, without typing its code each time.
- See what looks risky on your network, and who came and left.
- Check whether slow internet comes from your provider or from your Wi-Fi.
- See whether your Proxmox server, its virtual machines and your Tailscale devices are online.
- Find every device on your network, with its maker and open services.

## Which routers work

| | Any brand, no password | TP-Link, ASUS, FRITZ!Box | Cudy | OpenWrt | Netlink fibre |
|---|---|---|---|---|---|
| Connected devices and new-device alerts | Yes | Yes | Yes | Yes | Yes |
| Internet status, outages and speed test | Yes | Yes | Yes | Yes | Yes |
| Total speed and data | If UPnP is on | ASUS: yes. Others: if UPnP is on | Yes | Yes | Yes |
| Fibre signal | No | No | No | No | Yes |
| Real sockets with their lights | No | TP-Link, if the model tells it | Which devices are on cable | Yes | Yes, and the fibre |
| Which devices are on cable | No | Yes | Yes | No | Yes |
| Speed and data of each device | No | No | Yes | Wi-Fi devices | No |
| Blinking lights for each device | Green only | TP-Link: Wi-Fi devices. Others: green only | Yes | Wi-Fi devices | Wi-Fi devices |
| Wi-Fi names and channels | No | Yes | Yes | Yes | Yes |
| Restart, switches and automations | With a Home Assistant integration | Restart and Wi-Fi | With the Cudy Router integration | Yes | Yes |
| Block a device | With some integrations | TP-Link and FRITZ!Box | With the Cudy Router integration | If it is your main router | Yes |
| Alert when a cable is unplugged | No | TP-Link, if the model shows its sockets | Not with its original firmware | Yes | Yes |
| Change router settings ([full access](#full-access)) | No | No | Yes, if you turn it on | Yes, if you turn it on | Yes, if you turn it on |
| Dynamic DNS, and blocking a website | No | No | No | No | Yes, with full access |
| Security check | UPnP only | UPnP only | No | Port forwards and open Wi-Fi | Yes |
| Router password needed | No | Yes | Yes | Yes | Yes, and a code. The app can [fill in both](#netlink-the-code) |

**Any brand, without a password** works with routers like Netgear, D-Link, Huawei, ZTE, Tenda, or the box from your internet provider. Every brand locks its details differently, so without a login the app shows only what the router shares with every device at home. A TP-Link, ASUS or FRITZ!Box whose login does not work can use this type too.

![Dashboard with a router of another brand](images/any-router.png)

### Which integration your router needs

Most routers need nothing extra. For some controls the app uses an integration that you add to Home Assistant.

| Your router | Type to choose in the app | Integration in Home Assistant |
|---|---|---|
| **Cudy** with its original firmware | Cudy | For restart, the Wi-Fi timer and blocking: **Cudy Router** from HACS, version 1.3.51 or newer. Everything else works without it |
| **OpenWrt**, on a router of any brand | OpenWrt | None |
| **Netlink** fibre router | Netlink | None. If you also want its sensors, switches and actions as normal Home Assistant entities, add [Netlink Router](https://github.com/shanadoor1108/netlink-router) from HACS |
| **TP-Link Archer, Mercusys** | TP-Link | None. If the login does not work on your model: **TP-Link Router** from HACS |
| **TP-Link Deco** | Any brand, without a password | **TP-Link Deco** from HACS |
| **ASUS** | ASUS | None. To block devices: **AsusRouter** from HACS |
| **FRITZ!Box** | FRITZ!Box | None. If the login does not work: **AVM FRITZ!Box Tools** |
| **Netgear** | Any brand, without a password | **NETGEAR** |
| **UniFi** | Any brand, without a password | **UniFi Network** |
| **Huawei 4G/5G** | Any brand, without a password | **Huawei LTE** |
| **MikroTik** | Any brand, without a password | **Mikrotik Router** from HACS |
| **Xiaomi** | Any brand, without a password | **Xiaomi MiWiFi** from HACS |
| **D-Link, ZTE, Tenda, provider boxes** and others | Any brand, without a password | If there is one for your brand, its controls show up by themselves |
| **Managed switch**, any brand | Network center > Switches | None. Turn on SNMP on the switch, see [Managed switches](#managed-switches) |

The integrations are only for Home Assistant. On Windows you have everything that works with the router's own login.

## What you need

| | |
|---|---|
| **Home Assistant** | Home Assistant OS on a 64-bit PC, virtual machine or Raspberry Pi |
| **Or Windows** | A 64-bit Windows computer. It watches your network while the computer is on |
| **A router** | Any brand. Nothing to flash or install on it |
| **For Cudy** | The original firmware. Tested with a WR3000 V1.0 |
| **For OpenWrt** | The LuCI web page. Tested with OpenWrt 24.10 on a TP-Link RE650 v2 |
| **For TP-Link, ASUS, FRITZ!Box** | A router whose own page opens at home with a password. TP-Link: Archer or Mercusys. New, not tried on every model |
| **For a managed switch** | Optional. SNMP version 2c, or a small web page the app knows |
| **For Netlink** | A fibre router that asks for a code at login. Made for the XPON+2GE+1POTS+2WIFI model |

You can use one router or up to 12, in any mix. Except for Cudy and OpenWrt, Home Assistant must be on the same network as that router.

> This is an early version. Live monitoring was tested with the two routers above. The type without a password was tested on a real Cudy WR3000, and with a simulated router. The **TP-Link, ASUS and FRITZ!Box** logins were tested with simulated routers only, not with real ones. The **Netlink** type was tested with saved pages of a real router, and its login, automatic login and changes with a simulated one. The scanner and tools were tested on a real network from Windows. **Proxmox, Tailscale, Pi-hole and AdGuard Home** with a key, **full access**, **managed switches** and **all homes** were tested with simulated equipment only. The buttons, Wi-Fi switches, blocking, automations, phone alerts and MQTT devices were tested with simulated routers and a simulated Home Assistant. Please [tell us](https://github.com/shanadoor1108/my-network/issues) how yours works.

## Install

### In Home Assistant

1. Click the blue **Add app repository to My** button at the top of this page, then follow the steps to add it.
2. Open **My Network** in the list of apps and choose **Install**. This can take a few minutes.
3. Turn on **Show in sidebar** and **Start on boot**.
4. Choose **Start**.

If the button does not work, go to **Settings > Apps > Install app**, open the menu at the top right, choose **Repositories**, and paste `https://github.com/shanadoor1108/my-network`.

### On Windows

1. Open the [newest release](https://github.com/shanadoor1108/my-network/releases/latest) and download `My-Network-Windows.zip`.
2. Right-click the file and choose **Extract All**.
3. Open `My Network.exe`. Windows may show a blue warning, because the program is not signed by a company. To continue, choose **More info**, then **Run anyway**.
4. If Windows asks about Node.js on your network, allow it for **private networks**.

Nothing else needs to be installed. The page opens in its own window at `http://localhost:3001`. It keeps running after you close the window.

**Which one is better?** Home Assistant is on day and night, so it catches every alert, sends them to your phone and has more controls. Windows is the quickest way to try it.

## First setup

1. Open **My Network** and go to **Routers**. In Home Assistant it is in the side menu.
2. Choose **Find my router**. It fills in the type, name and address. You can also enter them by hand, for example `192.168.1.1`.
3. Choose **Add router**. **Any brand, without a password** is now ready, and its devices appear within a minute.
4. For the types with a login, go to **Dashboard** and enter the username and password you use on the router's own web page.
5. Repeat this for each router.

### TP-Link, ASUS and FRITZ!Box: log in

Choose the type of your router when you add it. If you added it earlier without a password and the app recognizes it, choose **Log in to it** on its card. Then enter the username and password of the router's own page on the **Dashboard**.

The app first checks that the router really is this brand, and only then sends the password.

| Brand | Good to know |
|---|---|
| **TP-Link Archer, Mercusys** | It allows only one person at a time. When you open the router's own page, the app logs out and tries again after 5 minutes. Models that work only with the TP-Link app, or only with an address that starts with https, are not supported |
| **ASUS** | If its page asks for a code, log in there once first. To block devices, add the AsusRouter integration from HACS |
| **FRITZ!Box** | Allow access for apps in the FRITZ!Box under **Home Network > Network > Network Settings**. Use a FRITZ!Box user that may change settings |

![Routers page with a TP-Link, an ASUS and a FRITZ!Box](images/routers.png)

### Netlink: the code

Netlink asks for a code at each login. The app shows it on the **Dashboard**:

1. Enter the username and password of the router's own web page.
2. Type the code you see next to **New code**.
3. Choose **Log in**.

The login is saved. Next time the password is filled in, and you type only the code. The app stays logged in until the router ends the login, for example after a restart. You then get an alert.

**Automatic login (off at first):** tick **Save the password** and **Log in again by itself**. The app then fills in the saved password and the code whenever the router ends the login. It stops after 2 refused tries and sends you an alert, so the router does not get locked. Use it only for your own router.

![Netlink login with the code from the router](images/netlink-login.png)

The **Fibre connection** card shows the signal, how much room is left before it is too weak, the temperature and errors, and a graph of the last 7 days. Closer to 0 is stronger.

![Fibre connection card with the red light, signal, temperature and errors](images/fibre.png)

| Signal received | The app says | What to do |
|---|---|---|
| Above -8 dBm | Too strong | Ask your provider to check it |
| -8 to -25 dBm | Good | Nothing |
| -25 to -27 dBm | Weak | Check that the fibre cable is not bent or loose |
| Below -27 dBm | Very weak | The internet can become slow or stop. Call your provider |

You also get an alert when the signal stays below -26 dBm.

![Dashboard with a Netlink fibre router and its fibre connection](images/netlink.png)

The app tries to find out by itself which router is behind which. If it gets this wrong, change **Internet from** on the **Routers** page.

## The pages

### Menu, animations and full screen

The menu is at the top of every page. On a phone, swipe it sideways. Some pages have more pages under them, such as **Switches** under **Network center**. **Stop animations** turns off all movement, also the blinking lights. **Full screen** is handy for a wall tablet or TV. Both are kept or used only on this device.

![The menu at the top with all pages](images/menu.png)

### Dashboard

Choose **Edit dashboard** at the top to turn each part on or off, and use the arrows to change the order. **Back to standard** undoes it. The choice is kept in this browser, so a wall tablet and your phone can look different. A part you turn off is still on its own page in the menu.

![Edit dashboard with a switch and arrows for each part](images/edit-dashboard.png)

**Connections and router health** has one box per router: its Wi-Fi names, how many devices are on Wi-Fi and on cable, and its memory, processor or fibre signal, as far as the router tells them.

### All homes

See two or more homes on one page, for example your own and your parents' home.

![Two homes next to each other with their routers, sockets and alerts](images/both-homes.png)

**Before you start:** install My Network 0.11.0 or newer and [Tailscale](https://tailscale.com) in both homes, with the same Tailscale account.

1. In the **other home**, open **Dashboard > All homes**. Under **Share this home**, tick **Let my other home see this home** and choose **Save**.
2. Copy the **Tailscale address** (it starts with 100) and the **key** you see there.
3. In the home where you want to see both, open **Dashboard > All homes**, enter the address and key under **Add your other home**, and choose **Add home**.

If My Network runs in Home Assistant in the home where you want to **see both**, turn off **Userspace networking** in the configuration of the Tailscale app there and restart it. Otherwise it can't reach the other home. On Windows this is not needed.

The other home sends only a summary: speed, routers, sockets, number of devices and alert titles. It is encrypted with the key. Logins and device addresses are never sent, and nothing can be changed from outside. You get an alert when the other home stops answering or has no internet.

### Hide details

Choose **Hide details** at the top of any page before you share a screenshot. It covers IP and MAC addresses, Wi-Fi names, the text of alerts, and router and device names. Group names stay visible.

![Device list with the private details covered](images/hide-details.png)

### Network center

At the top of each router are its real sockets with their lights: which one has a cable, how fast it is and how much data goes through. On a Netlink, the **red light** is the fibre. It blinks while the fibre is connected and goes dark when the signal is lost.

A Cudy tells which devices are on cable, but not which socket they use. If the number of sockets is wrong, change it on the **Routers** page. A TP-Link shows its sockets if the model tells them. Other brands don't share them.

Below the sockets, each box is one device and always keeps its place.

| Light | Meaning |
|---|---|
| **Green** | Connected |
| **Blue** | Download |
| **Orange** | Upload |
| **Faster blinking** | More data |
| **Red** | The fibre is connected (Netlink) |
| **All dark** | Offline, or no cable |

The lights show real traffic. If only the green light is on, the device is connected but quiet, or the router doesn't tell what it is doing:

- **Netlink** counts the traffic of Wi-Fi devices, but not of single devices on a cable. It tells how busy a device is, not its speed.
- **TP-Link** also counts only the traffic of Wi-Fi devices, and the app shows it as lights, not as a speed.
- **Other brands** don't share the traffic of single devices.

Choose **Enlarge** to show only the network center on the whole screen.

![Network center with the sockets of each router and one box per device](images/network-center.png)

![Network center of a Netlink with its red fibre light and LAN sockets](images/netlink-ports.png)

### Managed switches

A managed switch has its own settings page. The app shows every socket live: cable, speed, traffic, VLAN and which device is on it. If you allow it, you can also turn sockets on and off, change VLANs and limit traffic.

![One socket of a switch with its VLAN and traffic limits](images/switch-port.png)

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

An unmanaged switch has no settings and can't be read by any app. You can still draw it in [Data flow](#data-flow).

### Data flow

Shows how data moves from the internet at the top, through each router, down to every device. Thicker, faster lines mean more data right now. The devices are in rows by download today, most first:

1. **Most used**
2. **Less used**
3. **Low or idle**
4. **Use not known**, if the router does not tell the data of each device
5. **Offline**

Routers can't see unmanaged switches or extenders. You can add them here, then open a device and choose the switch under **Connected through**.

![Data flow from the internet through two routers and a switch to each device](images/data-flow.png)

### Devices

Every device with its connection, signal, data today, speed now and address. You can search, filter and sort the list.

![Device list with groups at the top](images/devices.png)

Click a name to open its settings:

- Give it your own name and picture.
- Put it in a group, such as Kids or Cameras.
- Get an alert when it goes offline, or when it uses more data in a day than you allow.
- Block its internet, now or every night.
- Show in Home Assistant whether it is home or away, for example for a phone.
- See its downloads for the last 14 days.
- See its address, router, signal and how long it is connected.

![Settings of one device](images/device.png)

### Block a device

Open a device and choose **Block internet**, or use the **Security** page. It has no internet until you unblock it. You can also block a whole group. The app refuses to block your routers and the computer it runs on.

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

### Security

![Security page with things to check, blocked devices and who came and left](images/security.png)

- **Things to check:** remote access from the internet, a low firewall, UPnP, DMZ, port forwards and Wi-Fi without a password, as far as your router shows them. New devices are listed too.
- **Block a device**, and see which ones are blocked.
- **Open services at home:** choose **Check now** to look for Telnet, FTP, Remote Desktop and screen sharing on your own devices.
- **Who came and left** in the last 24 hours.
- **Watch for me:** alerts when safety settings on a router change, when a LAN cable is unplugged, when a camera goes offline, or when a device uploads a lot.

This is a quick look, not a full security test. The app tells you what to change, but changes none of these settings by itself.

#### Cable alerts

You get an alert within seconds when a cable is unplugged, with the name of the socket and, on a managed switch, what was connected to it. You get another one when it is back. Turning off the device on that cable gives the same alert, because the socket can't tell the difference.

The alerts are on at first. Under **Watch for me**, choose **Choose the sockets** to turn off the ones you switch off every day, such as a TV. After a restart or outage of the router, the app first waits until it has settled.

A Cudy with its original firmware doesn't tell which socket has a cable. A managed switch behind it does.

### Wi-Fi

All Wi-Fi networks with their band and channel, and a list of devices with a weak signal. You can turn the Wi-Fi of a Cudy, Netlink, TP-Link, ASUS or FRITZ!Box off for 30 minutes to 8 hours, and it comes back by itself. On a Netlink this works only while the login to the router is still open.

![Wi-Fi networks with their switches, and devices with a weak signal](images/wifi.png)

### Servers

One card for each part of your network. A card you don't need can be turned off on the dashboard with **Edit dashboard**.

| Card | What it shows | What it needs |
|---|---|---|
| **Home Assistant** | Version, waiting updates, memory, and its network sockets with their lights | Nothing |
| **Proxmox** | Each server, its virtual machines and containers, storage, network sockets, bridges and VLANs | A key, or the Proxmox VE integration in Home Assistant |
| **Tailscale** | Which devices are online, exit nodes, and keys that end soon | A key, or the Tailscale integration |
| **VPN connections** | VPN tunnels on this server and on your routers | Nothing |
| **Pi-hole or AdGuard Home** | How much is blocked, and a switch to turn blocking off for some time | Its password, or its integration |
| **VLANs** | VLANs found on Home Assistant, Proxmox and OpenWrt | Nothing. A scan can't find hidden VLANs |

If Home Assistant already has the integration, the card shows by itself with fewer details. A key gives you more. Tailscale does not tell the speed of each device, so its blue and orange lights stay dark.

**Connect Proxmox**

1. In Proxmox, open **Datacenter > Permissions > API Tokens** and choose **Add**. Pick a user and name the token `mynetwork`.
2. Copy the token ID and the secret. The secret is shown only once.
3. Open **Permissions** and choose **Add > API Token Permission**. Use the path `/`, your token and the role **PVEAuditor**. This role can only look.
4. In My Network, open **Servers**, choose **Connect** on the Proxmox card, and enter the address, token ID and secret.

The app remembers the certificate of your server and sends the key only to that server. It only looks. It can't start, stop or change anything.

**Connect Tailscale**

1. In the Tailscale admin console, open **Settings > Trust credentials** and make an OAuth client.
2. Give it only **Devices > Core > Read**.
3. In My Network, open **Servers**, choose **Connect** on the Tailscale card, and enter the client ID and secret.

A normal API key works too: leave the client ID empty. It stops after 90 days at the latest.

**Connect Pi-hole or AdGuard Home**

Open **Servers** and choose **Connect** on the ad blocker card. Enter the address of Pi-hole 6 or AdGuard Home and its password. AdGuard Home also needs the username. If your Pi-hole asks for a second code, use an app password.

![Window to connect Proxmox with its steps](images/connect.png)

### Controls

| Router | What you can do |
|---|---|
| **Cudy** | [Full access](#full-access). With the Cudy Router integration also restart, each Wi-Fi band, and the other switches and buttons it offers for your model |
| **OpenWrt** | Restart it, switch each Wi-Fi band, restart only the Wi-Fi, and [full access](#full-access) |
| **Netlink** | Restart it, switch each Wi-Fi band, block devices, and [full access](#full-access). After a restart, type its code again, or use [automatic login](#netlink-the-code) |
| **TP-Link, ASUS, FRITZ!Box** with login | Restart it and switch each Wi-Fi band. Block devices on TP-Link and FRITZ!Box |
| **Any brand, without a password** | Use the restart button and switches of its Home Assistant integration, if there is one |

Without a login, add the integration in Home Assistant. Its controls then show up by themselves. See [which integration your router needs](#which-integration-your-router-needs).

A router with neither a login here nor an integration can be watched, but not controlled.

If an OpenWrt router receives your internet over Wi-Fi, that band is locked so you can't cut yourself off by accident. If an OpenWrt Wi-Fi change doesn't work, the router goes back to the old setting.

**Open router page** opens the router's own web page. It works while you are at home or connected through a VPN.

#### Full access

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

If an OpenWrt router gets its internet over Wi-Fi, the channel of that Wi-Fi is locked. Its port forwards need this router to be the one on the internet side. TP-Link, ASUS, FRITZ!Box and other brands don't have full access yet. Use their **Open router page** button.

![Settings of a Cudy router with full access](images/full-access-cudy.png)

![Settings of a Netlink router with full access](images/full-access-netlink.png)

![Settings of an OpenWrt router with full access](images/full-access.png)

![Controls for a Netlink router and the list for other brands](images/netlink-controls.png)

![Controls for a Cudy and an OpenWrt router](images/controls.png)

### Automation

Choose what to do, the time and the days. For example, restart a router every Monday at 04:00, or turn Wi-Fi off at 23:30 and on at 06:30.

**Restart when the internet is down** restarts a router if the internet stays down for 5 to 120 minutes. It is off until you turn it on, and it restarts at most twice a day and once an hour. The router needs a restart control, see [Controls](#controls).

If you add a rule that turns Wi-Fi off, also add one that turns it back on. The app warns you if it is missing.

![List of automations with times and days](images/automation.png)

### Statistics

**Data this month** shows how much of your internet plan you used. Enter your limit and the day your month starts, and you get an alert at 80% and at 100%. Only data used while the app was running can be counted.

The devices that used the most data today, in the last 7 days or in the last 30 days, and daily totals for each router. Amounts per device are estimates, and need a Cudy or OpenWrt router.

![Top devices and daily totals](images/statistics.png)

### Speed test

Measures download, upload and response time, and keeps earlier results. The page also shows your public IP address and country, internet outages and, if your router gets its internet over Wi-Fi, how strong that link is.

A test runs every night at 03:30 until you change or turn it off. **One test can use up to 800 MB on a fast line**, so turn it off if your data is limited.

![Speed test result, internet quality and earlier tests](images/speed-test.png)

#### Network scanner

Choose **Scan my network**. You see every device it finds, with its address, name, maker and open services such as a web page, camera video or a printer. Telnet and other risky ones are marked in yellow.

**What changed** compares it with the scan before: new and missing devices, and services that were opened or closed. **Address conflicts** warns you when two devices use the same address.

The scanner looks only at your own home network. Phones often use a private address, so their maker is not known.

![Network scanner with devices, makers and open services](images/scanner.png)

#### Tools

- **Ping:** does a website or device answer, and how fast?
- **Route:** the stops on the way to it.
- **DNS check:** which of your DNS servers answers, and how fast.
- **Wake a computer:** turns on a computer that is asleep or off. It needs a cable and Wake on LAN turned on.

![Tools with a route and the wake button](images/tools.png)

### Alerts

A list of everything that happened, such as new devices, outages and automations. You also get an alert when a cable is unplugged, when a managed switch or your other home does not answer, when Proxmox or your ad blocker does not answer for 2 minutes, when storage on Proxmox is 90% full, or when a key stops working. You can also get a daily summary at a time you choose, and a weekly report on Monday at 9:00.

![List of alerts](images/alerts.png)

### On a phone

The same pages also fit a phone screen in the Home Assistant app.

<img src="images/phone.png" alt="Network center on a phone" width="260"> <img src="images/phone-switches.png" alt="Switches page on a phone" width="260"> <img src="images/phone-netlink.png" alt="Network center of a Netlink on a phone" width="260"> <img src="images/phone-security.png" alt="Security page on a phone" width="260">

## Common jobs, step by step

**Block a device**

1. Open **Security**.
2. Under **Block a device**, choose the device, then **Block**.
3. To give it internet again, choose **Unblock** next to its name.

**No internet for a child's tablet at night**

1. Open **Devices** and click the tablet.
2. Turn on **Block its internet every night** and set the two times.
3. Choose **Save**.

**Restart a router every week**

1. Open **Automation**.
2. Choose the restart of your router, the time and the day.
3. Choose **Add automation**.

**Find out who uses all the internet** (Cudy and OpenWrt)

1. Open **Data flow**. The devices that used the most today are in the first row.
2. For more days, open **Statistics** and choose **7 days** or **30 days**.

**Get an alert when a camera stops working**

1. Open **Security**.
2. Under **Watch for me**, turn on **Alert me when a camera goes offline**.
3. For alerts on your phone, set up [Phone alerts](#phone-alerts).

**Put cameras in their own VLAN**

1. Make the VLAN on your router first, so that its devices get an address. The app shows it on the **Servers** page.
2. Open **Network center > Switches**, turn on **Allow changes** and choose **Add VLAN**.
3. Set the socket to your router to **Shared (tagged)**, and the sockets of the cameras to **Devices (untagged)**, then save.
4. Click each camera socket and choose the new VLAN under **VLAN of the devices here**.

## Phone alerts

1. Install the Home Assistant app on your phone and sign in.
2. In Home Assistant, go to **Settings > Apps > My Network > Configuration**.
3. In `notify_service`, enter your phone's notify name, for example `mobile_app_my_phone`.
4. Save, then restart My Network.

A new-device alert has two buttons: **Trust** and **Block internet**.

## Sensors for Home Assistant

Use these on your own dashboards and in your own automations:

| Sensor | Shows |
|---|---|
| `sensor.my_network_download` | Download speed now |
| `sensor.my_network_upload` | Upload speed now |
| `sensor.my_network_download_today` | Downloaded today |
| `sensor.my_network_upload_today` | Uploaded today |
| `sensor.my_network_devices_online` | Number of connected devices |
| `sensor.my_network_response_time` | Internet response time |
| `binary_sensor.my_network_internet` | Whether the internet works |
| `sensor.my_network_data_this_month` | Data used this month |

Each router also has its own sensors. Search for `my_network` in **Settings > Tools > States** to find them:

| Sensor | Shows |
|---|---|
| `binary_sensor.my_network_ROUTER` | Whether the router is online |
| `sensor.my_network_ROUTER_devices` | Number of connected devices |
| `sensor.my_network_ROUTER_memory` | Memory used (OpenWrt) |
| `sensor.my_network_ROUTER_fibre_signal` | Fibre signal (Netlink) |

**Who is home:** turn on **Show in Home Assistant if it is home or away** for a phone, and you get a `device_tracker.my_network_...` for your automations. It says away after 10 minutes without a sign of the phone.

### Routers as devices in Home Assistant

The sensors of My Network work without any setup. If you also want each router as its own device:

1. Install the **Mosquitto broker** app and add the **MQTT** integration in Home Assistant.
2. In My Network, open **Routers** and turn on **Show routers as devices**.
3. In Home Assistant, go to **Settings > Devices & services > MQTT**. Each router is listed there with its speed, devices and, for Netlink, its fibre values.

Turning it off, or removing a router, also removes the device.

### Ready-made dashboard card

On the **Routers** page, choose **Show card**, then **Copy**. In Home Assistant, open your dashboard and choose **Edit**, **Add card**, then **Manual**, and paste the text.

![Text of the ready-made dashboard card](images/dashboard-card.png)

## Updates

When a new version is out, Home Assistant shows an **Update** button in **Settings** and on the My Network app page. Choose **Update**. Your routers, logins, names and history stay.

**On Windows**, save a backup on the **Routers** page first. End **Node.js** in Task Manager, then extract the new zip over the old folder.

- **Update not showing yet?** Go to **Settings > Apps > Install app**, open the menu at the top right and choose **Check for updates**.
- **Update by itself:** turn on **Auto update** on the My Network app page.
- **What is new:** see the [list of changes](my_network/CHANGELOG.md).

Before you **remove** the app, choose **Save backup** on the **Routers** page. Removing it can delete your names and history.

## Help to improve it

Try it on your equipment and tell us how it works. You don't need to know programming. See [how to help](CONTRIBUTING.md).

## Privacy and safety

- Router passwords stay in the app's private folder in your Home Assistant. They are also part of Home Assistant backups, so keep those safe.
- Keys for Proxmox, Tailscale and your ad blocker, and logins of switches, are kept in the same place. Each one is sent only to its own service.
- On Windows, passwords are encrypted for your Windows account.
- SNMP version 2c and simple switch pages have no encryption. They are used only on your home network. Don't use a password there that you use anywhere else.
- **Share this home** is off at first. It opens one port (48100) that answers only your home network and Tailscale, only with the right key, and only with a summary. Never forward this port on your router.
- Your devices, history and passwords are not sent to anyone.
- The app contacts the internet only to check the connection (1.1.1.1 and 8.8.8.8) and to run speed tests and find your public IP (Cloudflare). If you connect Tailscale, it also asks Tailscale for your device list. **Tools** contacts the address you enter, and the DNS check also asks 1.1.1.1 and 8.8.8.8.
- The list of makers is part of the app, so a scan sends nothing to the internet.
- The app accepts only routers on your home network.
- Netlink remembers a login by address, not by browser. While My Network is logged in, other programs on the same Home Assistant could also open the router's pages.
- Except for Cudy and OpenWrt, the app sends a tiny packet to each address on your home network about every 45 seconds, to see who is there.
- The app runs on the host network, which it needs to see your devices. Its page still opens only through Home Assistant.
- The file from **Save backup** does not contain passwords.

## Problems and answers

| Problem | Try this |
|---|---|
| Login does not work | Use the login from the router's own web page. It is often `admin` on Cudy and `root` on OpenWrt |
| Router is not reachable | Check that its address opens in a browser at home |
| Netlink asks for its code again | The router ended the login. Type the new code on the **Dashboard**, or turn on [automatic login](#netlink-the-code). Also look under **Full access**: some routers restart by themselves every day, and that ends the login |
| Netlink does not accept the code | Choose **New code** and type it exactly, with capital and small letters. Also check the username and password |
| TP-Link, ASUS or FRITZ!Box login does not work | Close the router's own page and app, then try again. If your model does not work, remove the router and add it as **Any brand, without a password** |
| **Wired** shows 0 | The router may not tell which devices are on cable. OpenWrt and routers without a login don't. The socket lights still show a cable, if the router shares its sockets |
| A Netlink device shows **Home network** | It was on Wi-Fi a moment ago. If it is on a cable, it changes to **Wired** within about 10 minutes |
| No total speed | Turn on UPnP in the router's settings. UPnP also lets devices at home open ports, so leave it off if you don't want that |
| No devices on **Any brand, without a password** | Home Assistant must be on the same network as the router |
| Several devices show as one | Some Wi-Fi extenders hide the devices behind them |
| No cable alert | Open **Security** and look under **Watch for me**. A Cudy and routers without a login don't tell which socket has a cable |
| Too many cable alerts | Turn off the alert for that socket: **Security > Watch for me > Choose the sockets** |
| No SNMP answer from a switch | Turn on SNMP version 2c on the switch, allow the address of the computer My Network runs on, and check the community name |
| "This switch has another web page" | The app does not know this model. Choose **SNMP**, if the switch has it |
| VLANs of a switch can only be viewed | Its firmware has another page or a trunk group, or the SNMP write community is missing |
| The other home does not answer | Check that Tailscale is connected in both homes and that sharing is on there. In Home Assistant, turn off **Userspace networking** in the Tailscale app of the home where you view it |
| No Cudy restart or Wi-Fi switches | Install the Cudy Router integration, version 1.3.51 or newer. If you have more than one Cudy, choose the right one on the **Routers** page |
| No **Block internet** button | Open the device. The reason and what to do are shown there |
| A blocked device still works | It may have changed its private Wi-Fi address, or be using mobile data. Open connections can last a little longer |
| Netlink Wi-Fi did not come back by itself | The router ended the login. Type the code again on the **Dashboard**, or turn the Wi-Fi on at the router |
| A device shows an address instead of a name | Click it and enter your own name |
| **Show routers as devices** does not turn on | Install the Mosquitto broker app and add the MQTT integration first |
| Old logo still shows | Reload the page. In Home Assistant, clear the cache of the browser or phone app |
| Lights and lines don't move | Choose **Start animations** at the top |
| Proxmox shows, but with few details | It is read through its Home Assistant integration. Connect it with a key on the **Servers** page |
| Proxmox or Tailscale says the key does not work | Make a new key and check its rights. A normal Tailscale API key ends after 90 days at the latest |
| Scanner finds too few devices | It sees only the network Home Assistant is on, and the devices of your routers. Sleeping phones may not answer |
| No phone alerts | Check the name in `notify_service`, then restart My Network |
| The app does not start | Open its **Log** tab, and [report the problem](https://github.com/shanadoor1108/my-network/issues) with that text. Remove anything private first |

My Network is an independent project. It is not made or supported by any router brand or by Home Assistant.
