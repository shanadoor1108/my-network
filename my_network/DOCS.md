# My Network

[Full guide with pictures](https://github.com/shanadoor1108/my-network)

## First steps

1. Open **My Network** in the side menu and choose **Add router**.
2. Choose **Find my router**. It fills in the type, name and address. You can also enter them by hand.
3. Choose **Add router**.
4. For a Cudy or OpenWrt router, enter its username and password on the **Dashboard**. Other routers need no password.

## Types of router

- **Any other router:** connected devices, new-device alerts and internet status. If UPnP is on in the router, also total speed and data. Data per device is not available.
- **Cudy** on its original firmware (tested on a WR3000 V1.0): everything, including data per device.
- **OpenWrt** with the LuCI web page (tested with 24.10): everything, including data per device.

For other routers, the app must be on the same network as the router (the first three numbers of the address must match).

## Controls for other routers

If Home Assistant has an integration for your router, its restart button and switches appear on the **Controls** page. If they don't, choose its device on the **Routers** page.

## Cudy controls

Reading a Cudy works by itself. Its switches (Wi-Fi, LED, restart and more) come from the **Cudy Router** integration in HACS, version 1.3.51 or newer. To pause the internet of single devices, turn on client controls in that integration's options.

## Phone alerts

On the **Configuration** tab, enter your phone's notify name in `notify_service`, for example `mobile_app_my_phone`. Then restart the app.

## Settings on the Configuration tab

| Setting | Meaning |
|---|---|
| `cudy_...`, `openwrt_...` | Optional. Routers can also be added in the panel |
| `notify_new_devices` | Alert when a new device joins |
| `notify_problems` | Alert when the internet, a router or a watched device goes down |
| `notify_service` | The phone that gets the alerts |

## Privacy

Router passwords are stored in this app's private data folder in Home Assistant, and are part of Home Assistant backups. The app contacts the internet only to check the connection (1.1.1.1 and 8.8.8.8) and for the speed test (Cloudflare). A nightly speed test is on at first. You can turn it off on the **Speed test** page.

## Before you update or remove it

Updates keep your data. Removing the app can delete it, so first use **Save backup** on the **Routers** page. The backup does not contain passwords.
