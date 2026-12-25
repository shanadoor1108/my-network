# My Network for Home Assistant

See and control your Cudy and OpenWrt routers in one panel. You can see which devices are connected, how much data each one uses right now, and how the data moves through your home.

[![Add to Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fshanadoor1108%2Fmy-network)

![Dashboard with the network center, router health and live speed graphs](images/dashboard.png)

*All pictures on this page show example devices and example numbers.*

**On this page:** [What you can use it for](#what-you-can-use-it-for) · [What you need](#what-you-need) · [Install](#install) · [First setup](#first-setup) · [The pages](#the-pages) · [Phone alerts](#phone-alerts) · [Sensors](#sensors-for-home-assistant) · [Updates](#updates) · [Privacy](#privacy-and-safety) · [Problems and answers](#problems-and-answers)

## What you can use it for

- Find out which device is using all the internet.
- Get an alert when a new device joins your network.
- Get an alert when the internet, a router or a camera goes offline.
- Restart a router every week at a time you choose.
- Turn Wi-Fi off at night and on again in the morning.
- Pause the internet for the kids' devices.
- Check whether slow internet comes from your provider or from your Wi-Fi.

## What you need

| | |
|---|---|
| **Home Assistant** | Home Assistant OS on a 64-bit PC, virtual machine or Raspberry Pi |
| **Cudy router** | With its original firmware. Nothing to flash. Tested with a WR3000 V1.0 |
| **OpenWrt router** | With the LuCI web page. Nothing to install on it. Tested with OpenWrt 24.10 on a TP-Link RE650 v2 |

You can use one router or up to 12, in any mix of Cudy and OpenWrt.

To **control** a Cudy router, you also need the **Cudy Router** integration from HACS, version 1.3.51 or newer. Monitoring works without it.

> This is an early version. Live monitoring was tested with the two routers above. The buttons, automations and phone alerts were tested with simulated routers. Other models may work, but they have not been tried.

## Install

1. Click the blue **Add app repository to My** button at the top of this page, then follow the steps to add it.
2. Open **My Network** in the list of apps and choose **Install**. This can take a few minutes.
3. Turn on **Show in sidebar** and **Start on boot**.
4. Choose **Start**.

If the button does not work, go to **Settings > Apps > Install app**, open the menu at the top right, choose **Repositories**, and paste `https://github.com/shanadoor1108/my-network`.

## First setup

1. Open **My Network** in the side menu and go to **Routers**.
2. Choose the type, and enter a name and the router's address, for example `192.168.1.1`. Then choose **Add router**.
3. Go to **Dashboard** and enter that router's username and password. These are the ones you use on the router's own web page.
4. Repeat this for each router.

The app tries to find out by itself which router is behind which. If it gets this wrong, change **Internet from** on the **Routers** page.

![Routers page with two routers and the form to add another](images/routers.png)

## The pages

### Network center

Each port is one device and always keeps its place, like on a real network switch.

- **Blue light:** download
- **Orange light:** upload
- **Faster blinking:** more data
- **Dark:** offline

Choose **Full screen** to show it on a wall tablet or TV.

![Network center with one port per device](images/network-center.png)

### Data flow

Shows how data moves from the internet through each router to every device. Devices are ranked by download today, most first. Thicker, faster lines mean more data right now.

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

![Settings of one device](images/device.png)

Pausing works for devices on a Cudy router. First turn on client controls in the Cudy Router integration's options.

### Wi-Fi

All Wi-Fi networks with their band and channel, and a list of devices with a weak signal. You can turn a Cudy's Wi-Fi off for 30 minutes to 8 hours, and it comes back by itself.

### Controls

| Router | What you can do |
|---|---|
| **Cudy** | Restart it, switch each Wi-Fi band, and use the other switches, choices and buttons the Cudy Router integration offers for your model |
| **OpenWrt** | Restart it, switch each Wi-Fi band, and restart only the Wi-Fi |

If an OpenWrt router receives your internet over Wi-Fi, that band is locked so you can't cut yourself off by accident. If an OpenWrt Wi-Fi change doesn't work, the router goes back to the old setting.

![Controls for a Cudy and an OpenWrt router](images/controls.png)

### Automation

Choose what to do, the time and the days. For example, restart a router every Monday at 04:00, or turn Wi-Fi off at 23:30 and on at 06:30.

If you add a rule that turns Wi-Fi off, also add one that turns it back on. The app warns you if it is missing.

![List of automations with times and days](images/automation.png)

### Statistics

The devices that used the most data today, in the last 7 days or in the last 30 days, and daily totals for each router. Amounts per device are estimates.

![Top devices and daily totals](images/statistics.png)

### Speed test

Measures download, upload and response time, and keeps earlier results. The page also shows internet outages and, if your router gets its internet over Wi-Fi, how strong that link is.

A test runs every night at 03:30 until you change or turn it off. **One test can use up to 800 MB on a fast line**, so turn it off if your data is limited.

![Speed test result, internet quality and earlier tests](images/speed-test.png)

### Alerts

A list of everything that happened, such as new devices, outages and automations. You can also get a weekly report on Monday at 9:00.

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

## Updates

When a new version is out, Home Assistant shows an **Update** button in **Settings** and on the My Network app page. Choose **Update**. Your routers, logins, names and history stay.

- **Update not showing yet?** Go to **Settings > Apps > Install app**, open the menu at the top right and choose **Check for updates**.
- **Update by itself:** turn on **Auto update** on the My Network app page.
- **What is new:** see the [list of changes](my_network/CHANGELOG.md).

Before you **remove** the app, choose **Save backup** on the **Routers** page. Removing it can delete your names and history.

## Privacy and safety

- Router passwords stay in the app's private folder in your Home Assistant. They are also part of Home Assistant backups, so keep those safe.
- Your devices, history and passwords are not sent to anyone.
- The app contacts the internet only to check the connection (1.1.1.1 and 8.8.8.8) and to run speed tests (Cloudflare).
- The app accepts only routers on your home network.
- The file from **Save backup** does not contain passwords.

## Problems and answers

| Problem | Try this |
|---|---|
| Login does not work | Use the login from the router's own web page. It is often `admin` on Cudy and `root` on OpenWrt |
| Router is not reachable | Check that its address opens in a browser at home |
| No Cudy controls | Install the Cudy Router integration, version 1.3.51 or newer. If you have more than one Cudy, choose the right one on the **Routers** page |
| No **Pause internet** button | Turn on client controls in the Cudy Router integration's options |
| A device shows an address instead of a name | Click it and enter your own name |
| No phone alerts | Check the name in `notify_service`, then restart My Network |
| The app does not start | Open its **Log** tab, and [report the problem](https://github.com/shanadoor1108/my-network/issues) with that text. Remove anything private first |

My Network is an independent project. It is not made or supported by Cudy, TP-Link, OpenWrt or Home Assistant.
