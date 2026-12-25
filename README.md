# My Network for Home Assistant

See your home network in one panel, with **any router**. You can see which devices are connected, whether the internet works, and how much data you use. You can block a device, check your security and control the router. With the router's own login you see and control more. Cudy and OpenWrt also show the speed of each device, and Netlink fibre routers show their fibre signal.

[![Add to Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fshanadoor1108%2Fmy-network)

![Dashboard with the network center, connections, router health and live speed](images/dashboard.png)

*All pictures on this page show example devices and example numbers.*

**On this page:** [What is new](#what-is-new) · [What you can use it for](#what-you-can-use-it-for) · [Which routers work](#which-routers-work) · [What you need](#what-you-need) · [Install](#install) · [First setup](#first-setup) · [The pages](#the-pages) · [Common jobs](#common-jobs-step-by-step) · [Phone alerts](#phone-alerts) · [Sensors](#sensors-for-home-assistant) · [Updates](#updates) · [Privacy](#privacy-and-safety) · [Problems and answers](#problems-and-answers)

## What is new

**Version 0.9.2**

![Connections and router health of three routers in one card](images/connections.png)

- **[Log in to TP-Link Archer, Mercusys, ASUS and FRITZ!Box](#tp-link-asus-and-fritzbox-log-in)** with the router's own username and password.
- **[Edit dashboard](#dashboard):** choose what it shows and in which order. The device list is off at first.
- **Connections and router health** together in one card.
- **Wi-Fi names** with the Wi-Fi symbol for each router.
- **Netlink:** devices on a cable now show as **Wired**.

**Version 0.9.1**

![The fibre and LAN sockets of a Netlink with their lights](images/sockets.png)

- **Three lights on everything that is connected:** green for connected, blue for download and orange for upload.
- **Netlink:** the lights of each Wi-Fi device blink with its real activity.

**Version 0.9.0**

- **Real sockets** of each router, with blinking lights, cable speed and data.
- **Red fibre light** for Netlink. It blinks while the fibre is connected.
- **Block any device** from the panel, now or every night. See [what your router needs](#block-a-device).
- **Netlink controls:** restart, and Wi-Fi on and off for each band.
- **[Security page](#security):** risky settings, new and blocked devices, and who came and left.
- **Who is home** for your Home Assistant automations.
- **[Help for other brands](#controls):** which integration gives you the controls.

## What you can use it for

- See everything that is connected to your home network.
- Find out which device is using all the internet (Cudy and OpenWrt).
- Get an alert when a new device joins your network.
- Get an alert when the internet, a router or a camera goes offline.
- Restart a router every week at a time you choose, or when the internet stays down.
- Get an alert before you reach your monthly data limit.
- Get a short summary on your phone every evening.
- See whether your fibre signal is getting weaker (Netlink).
- Turn Wi-Fi off at night and on again in the morning.
- Block the internet for a device, now or every night.
- See what looks risky on your network, and who came and left.
- Check whether slow internet comes from your provider or from your Wi-Fi.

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
| Security check | UPnP only | UPnP only | No | Port forwards and open Wi-Fi | Yes |
| Router password needed | No | Yes | Yes | Yes | Yes, and a code |

**Any brand, without a password** works with routers like Netgear, D-Link, Huawei, ZTE, Tenda, or the box from your internet provider. Every brand locks its details differently, so without a login the app shows only what the router shares with every device at home. A TP-Link, ASUS or FRITZ!Box whose login does not work can use this type too.

![Dashboard with a router of another brand](images/any-router.png)

## What you need

| | |
|---|---|
| **Home Assistant** | Home Assistant OS on a 64-bit PC, virtual machine or Raspberry Pi |
| **A router** | Any brand. Nothing to flash or install on it |
| **For Cudy** | The original firmware. Tested with a WR3000 V1.0 |
| **For OpenWrt** | The LuCI web page. Tested with OpenWrt 24.10 on a TP-Link RE650 v2 |
| **For TP-Link, ASUS, FRITZ!Box** | A router whose own page opens at home with a password. TP-Link: Archer or Mercusys. New, not tried on every model |
| **For Netlink** | A fibre router that asks for a code at login. Made for the XPON+2GE+1POTS+2WIFI model |

You can use one router or up to 12, in any mix. Except for Cudy and OpenWrt, Home Assistant must be on the same network as that router.

To **control** a Cudy router, you also need the **Cudy Router** integration from HACS, version 1.3.51 or newer. Monitoring works without it.

> This is an early version. Live monitoring was tested with the two routers above. The type without a password was tested on a real Cudy WR3000, and with a simulated router. The **TP-Link, ASUS and FRITZ!Box** logins were tested with simulated routers only, not with real ones. The **Netlink** type was tested with saved pages of a real router, and its login with a simulated one. The buttons, Wi-Fi switches, blocking, automations, phone alerts and MQTT devices were tested with simulated routers and a simulated Home Assistant. Please [tell us](https://github.com/shanadoor1108/my-network/issues) how yours works.

## Install

1. Click the blue **Add app repository to My** button at the top of this page, then follow the steps to add it.
2. Open **My Network** in the list of apps and choose **Install**. This can take a few minutes.
3. Turn on **Show in sidebar** and **Start on boot**.
4. Choose **Start**.

If the button does not work, go to **Settings > Apps > Install app**, open the menu at the top right, choose **Repositories**, and paste `https://github.com/shanadoor1108/my-network`.

## First setup

1. Open **My Network** in the side menu and go to **Routers**.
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

### Netlink: type the code

Netlink asks for a code at each login. The app shows it on the **Dashboard**:

1. Enter the username and password of the router's own web page.
2. Type the code you see next to **New code**.
3. Choose **Log in**.

The login is saved. Next time the password is filled in, and you type only the code. The app stays logged in until the router ends the login, for example after a restart. You then get an alert.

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

### Menu and full screen

The menu on the left shows only its pictures. Point at it to open it, or choose **Keep menu open** at the bottom. **Full screen** at the top of every page is handy for a wall tablet or TV.

| Page | What it is for |
|---|---|
| **Dashboard** | Everything important on one page. You choose what it shows |
| **Network center** | Each router with its sockets and devices, and their blinking lights |
| **Data flow** | How data moves from the internet to each device |
| **Devices** | List of all devices, their settings and groups |
| **Wi-Fi** | Wi-Fi networks, and devices with a weak signal |
| **Controls** | Restart, Wi-Fi and other switches |
| **Automation** | Things that happen at a set time |
| **Security** | Risks, blocked devices, and who came and left |
| **Statistics** | Data used by day, by device and this month |
| **Speed test** | Internet speed, response time and outages |
| **Alerts** | Everything that happened |
| **Routers** | Add or remove routers, backup and dashboard card |

![The open menu with all pages](images/menu.png)

### Dashboard

Choose **Edit dashboard** at the top to turn each part on or off, and use the arrows to change the order. **Back to standard** undoes it. The choice is kept in this browser, so a wall tablet and your phone can look different. A part you turn off is still on its own page in the menu.

![Edit dashboard with a switch and arrows for each part](images/edit-dashboard.png)

**Connections and router health** has one box per router: its Wi-Fi names, how many devices are on Wi-Fi and on cable, and its memory, processor or fibre signal, as far as the router tells them.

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

### Data flow

Shows how data moves from the internet at the top, through each router, down to every device. Thicker, faster lines mean more data right now. The devices are in rows by download today, most first:

1. **Most used**
2. **Less used**
3. **Low or idle**
4. **Use not known**, if the router does not tell the data of each device
5. **Offline**

Routers can't see simple network switches or extenders. You can add them here, then open a device and choose the switch under **Connected through**.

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
- **Watch for me:** alerts when safety settings on a router change, when a camera goes offline, or when a device uploads a lot.

This is a quick look, not a full security test. The app tells you what to change, but changes none of these settings by itself.

### Wi-Fi

All Wi-Fi networks with their band and channel, and a list of devices with a weak signal. You can turn the Wi-Fi of a Cudy, Netlink, TP-Link, ASUS or FRITZ!Box off for 30 minutes to 8 hours, and it comes back by itself. On a Netlink this works only while the login to the router is still open.

![Wi-Fi networks with their switches, and devices with a weak signal](images/wifi.png)

### Controls

| Router | What you can do |
|---|---|
| **Cudy** | Restart it, switch each Wi-Fi band, and use the other switches, choices and buttons the Cudy Router integration offers for your model |
| **OpenWrt** | Restart it, switch each Wi-Fi band, and restart only the Wi-Fi |
| **Netlink** | Restart it, switch each Wi-Fi band, and block devices. After a restart, type its code again |
| **TP-Link, ASUS, FRITZ!Box** with login | Restart it and switch each Wi-Fi band. Block devices on TP-Link and FRITZ!Box |
| **Any brand, without a password** | Use the restart button and switches of its Home Assistant integration, if there is one |

Without a login, add the integration in Home Assistant. Its controls then show up by themselves:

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

A router with neither a login here nor an integration can be watched, but not controlled.

If an OpenWrt router receives your internet over Wi-Fi, that band is locked so you can't cut yourself off by accident. If an OpenWrt Wi-Fi change doesn't work, the router goes back to the old setting.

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

### Alerts

A list of everything that happened, such as new devices, outages and automations. You can also get a daily summary at a time you choose, and a weekly report on Monday at 9:00.

![List of alerts](images/alerts.png)

### On a phone

The same pages also fit a phone screen in the Home Assistant app.

<img src="images/phone.png" alt="Network center on a phone" width="260"> <img src="images/phone-netlink.png" alt="Network center of a Netlink on a phone" width="260"> <img src="images/phone-security.png" alt="Security page on a phone" width="260">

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

- **Update not showing yet?** Go to **Settings > Apps > Install app**, open the menu at the top right and choose **Check for updates**.
- **Update by itself:** turn on **Auto update** on the My Network app page.
- **What is new:** see the [list of changes](my_network/CHANGELOG.md).

Before you **remove** the app, choose **Save backup** on the **Routers** page. Removing it can delete your names and history.

## Privacy and safety

- Router passwords stay in the app's private folder in your Home Assistant. They are also part of Home Assistant backups, so keep those safe.
- Your devices, history and passwords are not sent to anyone.
- The app contacts the internet only to check the connection (1.1.1.1 and 8.8.8.8) and to run speed tests and find your public IP (Cloudflare).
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
| Netlink asks for its code again | The router ended the login. Type the new code on the **Dashboard** |
| Netlink does not accept the code | Choose **New code** and type it exactly, with capital and small letters. Also check the username and password |
| TP-Link, ASUS or FRITZ!Box login does not work | Close the router's own page and app, then try again. If your model does not work, remove the router and add it as **Any brand, without a password** |
| **Wired** shows 0 | The router may not tell which devices are on cable. OpenWrt and routers without a login don't. The socket lights still show a cable, if the router shares its sockets |
| A Netlink device shows **Home network** | It was on Wi-Fi a moment ago. If it is on a cable, it changes to **Wired** within about 10 minutes |
| No total speed | Turn on UPnP in the router's settings. UPnP also lets devices at home open ports, so leave it off if you don't want that |
| No devices on **Any brand, without a password** | Home Assistant must be on the same network as the router |
| Several devices show as one | Some Wi-Fi extenders hide the devices behind them |
| No Cudy controls | Install the Cudy Router integration, version 1.3.51 or newer. If you have more than one Cudy, choose the right one on the **Routers** page |
| No **Block internet** button | Open the device. The reason and what to do are shown there |
| A blocked device still works | It may have changed its private Wi-Fi address, or be using mobile data. Open connections can last a little longer |
| Netlink Wi-Fi did not come back by itself | The router ended the login. Type the code again on the **Dashboard**, or turn the Wi-Fi on at the router |
| A device shows an address instead of a name | Click it and enter your own name |
| **Show routers as devices** does not turn on | Install the Mosquitto broker app and add the MQTT integration first |
| No phone alerts | Check the name in `notify_service`, then restart My Network |
| The app does not start | Open its **Log** tab, and [report the problem](https://github.com/shanadoor1108/my-network/issues) with that text. Remove anything private first |

My Network is an independent project. It is not made or supported by any router brand or by Home Assistant.
