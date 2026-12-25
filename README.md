# My Network for Home Assistant

See your home network in one panel, with **any router**. You can see which devices are connected, whether the internet works, and how much data you use. With Cudy and OpenWrt routers you also see the speed of each device, and you can control the router. Netlink fibre routers also show the strength of their fibre signal.

[![Add to Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fshanadoor1108%2Fmy-network)

![Dashboard with the network center, router health and live speed graphs](images/dashboard.png)

*All pictures on this page show example devices and example numbers.*

**On this page:** [What you can use it for](#what-you-can-use-it-for) · [Which routers work](#which-routers-work) · [What you need](#what-you-need) · [Install](#install) · [First setup](#first-setup) · [The pages](#the-pages) · [Phone alerts](#phone-alerts) · [Sensors](#sensors-for-home-assistant) · [Updates](#updates) · [Privacy](#privacy-and-safety) · [Problems and answers](#problems-and-answers)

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
- Pause the internet for the kids' devices (Cudy).
- Check whether slow internet comes from your provider or from your Wi-Fi.

## Which routers work

| | Any other router | Cudy | OpenWrt | Netlink fibre |
|---|---|---|---|---|
| Connected devices and new-device alerts | Yes | Yes | Yes | Yes |
| Internet status, outages and speed test | Yes | Yes | Yes | Yes |
| Total speed and data | If UPnP is on | Yes | Yes | Yes |
| Fibre signal | No | No | No | Yes |
| Speed and data of each device | No | Yes | Wi-Fi devices | No |
| Wi-Fi networks and signal | No | Yes | Yes | Signal only |
| Restart, switches and automations | With a Home Assistant integration | With the Cudy Router integration | Yes | With a Home Assistant integration |
| Router password needed | No | Yes | Yes | Yes, and a code |

**Any other router** means brands like TP-Link, ASUS, Netgear, D-Link, Huawei, ZTE, Tenda, FRITZ!Box, or the box from your internet provider. Every brand locks its details differently, so the app shows what the router shares with every device at home.

![Dashboard with a router of another brand](images/any-router.png)

## What you need

| | |
|---|---|
| **Home Assistant** | Home Assistant OS on a 64-bit PC, virtual machine or Raspberry Pi |
| **A router** | Any brand. Nothing to flash or install on it |
| **For Cudy** | The original firmware. Tested with a WR3000 V1.0 |
| **For OpenWrt** | The LuCI web page. Tested with OpenWrt 24.10 on a TP-Link RE650 v2 |
| **For Netlink** | A fibre router that asks for a code at login. Made for the XPON+2GE+1POTS+2WIFI model |

You can use one router or up to 12, in any mix. For the **Netlink** and **Any other router** types, Home Assistant must be on the same network as that router.

To **control** a Cudy router, you also need the **Cudy Router** integration from HACS, version 1.3.51 or newer. Monitoring works without it.

> This is an early version. Live monitoring was tested with the two routers above. The **Any other router** type was tested on a real Cudy WR3000 without its password, and with a simulated router. The **Netlink** type was tested with saved pages of a real router, and its login with a simulated one. The buttons, automations, phone alerts and MQTT devices were tested with simulated routers and a simulated Home Assistant. Other brands have not been tried yet, so [tell us](https://github.com/shanadoor1108/my-network/issues) how yours works.

## Install

1. Click the blue **Add app repository to My** button at the top of this page, then follow the steps to add it.
2. Open **My Network** in the list of apps and choose **Install**. This can take a few minutes.
3. Turn on **Show in sidebar** and **Start on boot**.
4. Choose **Start**.

If the button does not work, go to **Settings > Apps > Install app**, open the menu at the top right, choose **Repositories**, and paste `https://github.com/shanadoor1108/my-network`.

## First setup

1. Open **My Network** in the side menu and go to **Routers**.
2. Choose **Find my router**. It fills in the type, name and address. You can also enter them by hand, for example `192.168.1.1`.
3. Choose **Add router**. **Any other router** is now ready, and its devices appear within a minute.
4. For Cudy or OpenWrt, go to **Dashboard** and enter the username and password you use on the router's own web page.
5. Repeat this for each router.

### Netlink: type the code

Netlink asks for a code at each login. The app shows it on the **Dashboard**:

1. Enter the username and password of the router's own web page.
2. Type the code you see next to **New code**.
3. Choose **Log in**.

The login is saved. Next time the password is filled in, and you type only the code. The app stays logged in until the router ends the login, for example after a restart. You then get an alert.

![Netlink login with the code from the router](images/netlink-login.png)

The **Fibre connection** card shows the signal, how much room is left before it is too weak, the temperature and errors, and a graph of the last 7 days. Closer to 0 is stronger. Below -27 dBm the internet can become slow or stop.

![Dashboard with a Netlink fibre router and its fibre connection](images/netlink.png)

The app tries to find out by itself which router is behind which. If it gets this wrong, change **Internet from** on the **Routers** page.

![Routers page with a router and the form to add another](images/routers.png)

## The pages

### Menu and full screen

The menu on the left shows only its pictures. Point at it to open it, or choose **Keep menu open** at the bottom. **Full screen** at the top of every page is handy for a wall tablet or TV.

### Hide details

Choose **Hide details** at the top of any page before you share a screenshot. It covers IP and MAC addresses, Wi-Fi names, the text of alerts, and router and device names. Group names stay visible.

![Device list with the private details covered](images/hide-details.png)

### Network center

Each port is one device and always keeps its place, like on a real network switch.

- **Blue light:** download
- **Orange light:** upload
- **Faster blinking:** more data
- **Green:** connected, but the router does not tell its speed
- **Dark:** offline

Choose **Enlarge** to show only the network center on the whole screen.

![Network center with one port per device](images/network-center.png)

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
- Pause its internet, now or every night.
- See its downloads for the last 14 days.
- See its address, router, signal and how long it is connected.

![Settings of one device](images/device.png)

Pausing works for devices on a Cudy router. First turn on client controls in the Cudy Router integration's options.

### Wi-Fi

All Wi-Fi networks with their band and channel, and a list of devices with a weak signal. You can turn a Cudy's Wi-Fi off for 30 minutes to 8 hours, and it comes back by itself.

### Controls

| Router | What you can do |
|---|---|
| **Cudy** | Restart it, switch each Wi-Fi band, and use the other switches, choices and buttons the Cudy Router integration offers for your model |
| **OpenWrt** | Restart it, switch each Wi-Fi band, and restart only the Wi-Fi |
| **Any other router** | Use the restart button and switches of its Home Assistant integration, if there is one |

If an OpenWrt router receives your internet over Wi-Fi, that band is locked so you can't cut yourself off by accident. If an OpenWrt Wi-Fi change doesn't work, the router goes back to the old setting.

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

<img src="images/phone.png" alt="Network center on a phone" width="300">

## Phone alerts

1. Install the Home Assistant app on your phone and sign in.
2. In Home Assistant, go to **Settings > Apps > My Network > Configuration**.
3. In `notify_service`, enter your phone's notify name, for example `mobile_app_my_phone`.
4. Save, then restart My Network.

A new-device alert has two buttons: **Trust** and **Pause internet**.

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
- For the **Netlink** and **Any other router** types, the app sends a tiny packet to each address on your home network about every 45 seconds, to see who is there.
- The app runs on the host network, which it needs to see your devices. Its page still opens only through Home Assistant.
- The file from **Save backup** does not contain passwords.

## Problems and answers

| Problem | Try this |
|---|---|
| Login does not work | Use the login from the router's own web page. It is often `admin` on Cudy and `root` on OpenWrt |
| Router is not reachable | Check that its address opens in a browser at home |
| Netlink asks for its code again | The router ended the login. Type the new code on the **Dashboard** |
| Netlink does not accept the code | Choose **New code** and type it exactly, with capital and small letters. Also check the username and password |
| No total speed | Turn on UPnP in the router's settings. UPnP also lets devices at home open ports, so leave it off if you don't want that |
| No devices on **Any other router** | Home Assistant must be on the same network as the router |
| Several devices show as one | Some Wi-Fi extenders hide the devices behind them |
| No Cudy controls | Install the Cudy Router integration, version 1.3.51 or newer. If you have more than one Cudy, choose the right one on the **Routers** page |
| No **Pause internet** button | Turn on client controls in the Cudy Router integration's options |
| A device shows an address instead of a name | Click it and enter your own name |
| **Show routers as devices** does not turn on | Install the Mosquitto broker app and add the MQTT integration first |
| No phone alerts | Check the name in `notify_service`, then restart My Network |
| The app does not start | Open its **Log** tab, and [report the problem](https://github.com/shanadoor1108/my-network/issues) with that text. Remove anything private first |

My Network is an independent project. It is not made or supported by Cudy, TP-Link, OpenWrt or Home Assistant.
