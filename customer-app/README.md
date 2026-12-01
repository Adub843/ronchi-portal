# Ronchi Portal for customers (the program customers install)

One Windows program with three tabs:

| Tab | What it is |
| --- | --- |
| Parts and machines | The customer site (`brand/brand.json` `partsUrl`): parts lookup, alarm help, training. Customers sign in there. |
| Help center | The customer knowledge base (`helpUrl`). |
| Get remote help | Ronchi Connect: a 9-digit code, an Allow prompt, a red bar for the whole session, End session. |

The remote help half is the customer side of Ronchi Connect v0.1 (repository `ronchi-connect`,
folder `desktop/`), with the staff side removed. Ronchi staff connect from the portal
(Service > Ronchi Connect), not from this program.

## Where things are

| I want to change... | Look in |
| --- | --- |
| Name, logo, site addresses, server address | `brand/brand.json` |
| The tab bar | `src/renderer/index.html`, `src/renderer/shell.css`, `src/renderer/js/app.js` |
| How the sites are shown and kept to their own address | `siteView` in `src/main/main.js` |
| The code screen and the Allow prompt | `src/renderer/js/customer-view.js` |
| Screen sharing and what the customer allows | `src/renderer/js/host-controller.js` |
| Mouse and keyboard on the customer's computer | `src/main/input.js` |
| The red bar | `src/renderer/banner.html`, `showBanner` in `src/main/main.js` |

## Safety rules kept in the main process

- The screen is captured only while a session the customer allowed is running.
- Mouse and keyboard are used only while that session has control switched on.
- The red bar shows for the whole session; closing it ends the session. Ctrl + Alt + Shift + X ends it from anywhere.
- The two sites get nothing from the computer (no preload), and can't leave their own address inside the program.

## Run and build

```
npm install
npm start                 # uses brand/brand.json
npm run dist              # Windows installer in dist/ (run on Windows)
```

The installer is also built by GitHub Actions: Actions > Customer program > Run workflow.
It is not code signed yet, so Windows shows an "unknown publisher" warning on install.

## Test a whole session on one computer

Start a local copy of the portal with a person who can sign in, then:

```
PORTAL=http://localhost:8787 PARTS=http://localhost:8789/ STAFF_USER=... STAFF_PASS=... npm run test:e2e
```

On Linux without a screen: `xvfb-run -a -s "-screen 0 1280x800x24" npm run test:e2e`.
