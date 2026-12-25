# My Network

[Full guide with pictures](https://github.com/shanadoor1108/my-network)

## First steps

1. Open **My Network** in the side menu and choose **Add router**.
2. Choose the type, and enter a name and the router's address, for example `192.168.1.1`.
3. On the **Dashboard**, enter that router's username and password.

Works with Cudy routers on their original firmware (tested on a WR3000 V1.0) and OpenWrt routers with the LuCI web page (tested with 24.10).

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
