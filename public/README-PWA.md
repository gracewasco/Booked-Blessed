# Adding PWA support to Booked & Blessed

This turns your Vercel site into an installable app — an icon on the home screen,
opens full-screen without browser chrome, works basically like a native app.

## 1. Copy these files into your project

In your `booked-and-blessed` folder (the one on your computer, in Downloads),
copy everything from this download into the `public` folder:

```
booked-and-blessed/
  public/
    manifest.json      <- add this
    sw.js               <- add this
    icons/              <- add this whole folder
      icon-192.png
      icon-512.png
      icon-512-maskable.png
      apple-touch-icon.png
```

If your project doesn't have a `public` folder yet, create one at the top level
(same place as `package.json`).

## 2. Update index.html

Open `index.html` in the project and add these lines inside the `<head>` section
(anywhere between `<head>` and `</head>` is fine):

```html
<link rel="manifest" href="/manifest.json" />
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
```

## 3. Register the service worker

Open `src/main.jsx` and add this to the bottom of the file:

```js
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js");
  });
}
```

## 4. Push it up

Same as before:

```bash
git add .
git commit -m "add PWA support"
git push
```

Vercel will automatically redeploy. Give it a minute or two.

## 5. Install it on your phone

- **iPhone**: open the site in Safari, tap the Share icon, tap "Add to Home Screen."
- **Android**: open the site in Chrome, tap the three-dot menu, tap "Install app"
  (or you may see an automatic install banner).

Once installed, it opens from the home screen icon like a normal app, full-screen,
no browser address bar.
