import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      // Registered in main.tsx, and only on the web: the Android app ships its files inside it.
      injectRegister: false,
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Purple Sector',
        short_name: 'Purple Sector',
        description: 'Lap timing with a live sector delta, for track days and rally events.',
        // The default theme's page colour: Android paints the start screen and the system bars with these.
        theme_color: '#121214',
        background_color: '#121214',
        display: 'standalone',
        // Always upright; the drive screen turns its own content from gravity (Drive.tsx useSideways).
        orientation: 'portrait',
        start_url: '/',
        icons: [
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
          { src: 'icon-maskable.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,woff2}'],
        // The 1.9 MB map library isn't part of the install download; it's kept the first time a map opens.
        // Same for the photo check (TensorFlow and its model), loaded only when someone picks a profile photo.
        globIgnores: ['**/MapView-*.js', '**/MapView-*.css', '**/photo-check-*.js'],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.origin === self.location.origin && /\/assets\/MapView-[^/]+\.(js|css)$/.test(url.pathname),
            handler: 'CacheFirst',
            options: { cacheName: 'map-library', expiration: { maxEntries: 4 } },
          },
          {
            urlPattern: ({ url }) => url.origin === self.location.origin && /\/assets\/photo-check-[^/]+\.js$/.test(url.pathname),
            handler: 'CacheFirst',
            options: { cacheName: 'photo-check', expiration: { maxEntries: 4 } },
          },
        ],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        navigateFallback: '/index.html',
        // Firebase's own pages (Google sign-in handler and iframe) must reach Hosting, not the app shell.
        navigateFallbackDenylist: [/^\/__\//],
      },
    }),
  ],
  build: {
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      output: {
        // Libraries in their own chunks keep their file names across deploys, so an update
        // re-downloads only the app code. mapbox-gl stays with the lazy map screen.
        manualChunks(id) {
          // Vite's lazy-import helper otherwise lands in the first lazy chunk (the 5 MB photo check), which every start then preloads.
          if (id.includes('vite/preload-helper')) return 'react';
          if (/node_modules\/(@firebase|firebase|idb)\//.test(id)) return 'firebase';
          if (/node_modules\/(react|react-dom|scheduler|react-router|react-router-dom|@remix-run)\//.test(id)) return 'react';
          if (/node_modules\/(@tensorflow|nsfwjs|seedrandom|long)\//.test(id) || /src\/lib\/photoCheck/.test(id)) return 'photo-check';
        },
      },
    },
  },
});
