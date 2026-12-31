# Scudo

A userscript that blocks popups, ads and other web annoyances, and collects no data. *Scudo* is Italian for shield.

[Leggi in italiano](README.it.md)

## What it does

- **Popups:** blocks popups, popunders, invisible layers that steal your click, and the traps used by streaming players. A small notice lets you open the page anyway or allow the site.
- **Ads and trackers:** hides common ads and stops calls to well-known ad and tracking domains. The [Pi-hole filters](#use-it-with-pi-hole) add about 100,000 more domains.
- **Annoyances:** rejects cookie banners (or hides them), says no to notification requests, and hides newsletter popups, floating videos and small autoplaying videos.
- **Clean links:** removes `utm_`, `fbclid`, `gclid` and similar tracking codes.
- **YouTube:** removes video ads and sponsored boxes. An optional focus mode shows only the topics you choose.

From the Tampermonkey menu you can turn off tracker blocking, YouTube and each annoyance separately, allow popups on a site, or turn Scudo off on a site. The menu is in English or Italian, depending on your browser.

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/).
2. In Chrome, open the Tampermonkey extension details and turn on **Allow User Scripts**.
3. Open [scudo.user.js](https://raw.githubusercontent.com/MindfulLearner/scudo/main/scudo.user.js) and press **Install**.

## Use it with Pi-hole

Scudo works on its own, but it goes well with [Pi-hole](https://pi-hole.net/). Pi-hole blocks whole domains for every device in your home. Scudo handles what DNS cannot see: popups, overlays, and ads served by the site itself.

Pi-hole can also host the EasyList filters for Scudo. On the Pi-hole:

```sh
curl -O https://raw.githubusercontent.com/MindfulLearner/scudo/main/pihole/build_filters.py
sudo python3 build_filters.py /var/www/html/scudo
```

Then, in the browser:

1. Open the Tampermonkey menu and choose **Filters from your Pi-hole**.
2. Enter `http://pi.hole/scudo`, or use your Pi-hole's IP address.
3. When Tampermonkey asks, allow the connection to your Pi-hole.

Run the second command again whenever you want fresh filters, for example once a week with cron. Scudo checks for a new version every 12 hours.

- The script needs Python 3 and about 120 MB of free memory. On a small Pi-hole, run it on another computer and copy the folder over.
- No Pi-hole password is needed: these are plain static files, and any web server can host them.

## Privacy

- By default Scudo makes no connections of its own. If you set a filter address, it downloads files from that address only.
- Tampermonkey checks this repository for script updates. You can turn that off in its settings.
- Settings and the optional statistics stay in Tampermonkey, in your browser.

## Limits

- Popups to other sites are blocked even when you click, so some "Sign in with..." windows need **Allow on this site** once.
- YouTube changes often, and ad blocking there can stop working until the script is updated.
- A userscript cannot block every network request. For that, use Pi-hole or a full ad blocker as well.

## Development

```sh
npm install
npx playwright install chromium
npm test
```

The tests run in a real browser against local pages. Code comments are in Italian.

## Credits and license

Four popup ideas come from [AdGuard PopupBlocker](https://github.com/AdguardTeam/PopupBlocker), rewritten from scratch. The filters are built on your machine from [EasyList](https://easylist.to/), EasyPrivacy, EasyList Italy and Fanboy's Annoyance List; they are not included here and keep their own licenses.

Written with help from an AI assistant. Released under [GPL-3.0-or-later](LICENSE).
