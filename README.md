# WebMod

WebMod plays ProTracker MOD and Impulse Tracker IT modules in the browser. The pattern view follows the playhead and shows each channel's notes, instruments, and effects. You can jump to an order or row, seek by time, mute individual channels, or repeat the current sequence.

## Run locally

Requires Node.js 20.19+ or 22.12+.

```sh
npm install
npm run dev
```

Open the URL Vite prints. Press **O** to open a module or drop a file anywhere in the player. Press **Space** to play or pause. Selected files are read locally by the browser.

## Deploy as a static site

```sh
npm ci
npm run build
```

Upload the contents of `dist/` to a static host. Keep `index.html` and the `assets/` directory together. The build contains only HTML, CSS, and JavaScript. It bundles the playback library and uses relative paths so it can also run from a subdirectory such as `/webmod/`.

Use HTTPS on the host. For a local preview, run `npm run preview` and open the localhost URL it prints. Node.js is needed to build the files. A static web server is sufficient to serve them.

## Playback library

The open-source [ModPlayJS](https://github.com/modplayjs/modplayjs) TypeScript library handles module parsing, tracker effects, and stereo mixing. WebMod uses the library's MOD and IT loaders and software mixer, with an AudioWorklet connecting the mixer to the browser's audio output.

## License

WebMod's code is released under the [MIT License](LICENSE). The [license and attribution notices](public/licenses.html) for the bundled code ship as `licenses.html` in the static build. Module files retain their own rights and licenses.
