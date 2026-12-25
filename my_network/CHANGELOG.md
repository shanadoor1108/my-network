# Changelog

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
