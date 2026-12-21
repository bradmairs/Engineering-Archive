/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        // SirisOS's "Liquid Glass" ice-blue accent (see sirisos/apps/web/src/glass/glass.css) —
        // 400/600 are its dark-mode --accent/--accent-strong, 700/800 its light-mode equivalents,
        // so this app's primary color is the literal same hex as the rest of the Siris family.
        brand: {
          50: "#eafbff",
          100: "#d2f4ff",
          200: "#a6e9ff",
          300: "#79deff",
          400: "#5fd3ff",
          500: "#38c0ee",
          600: "#26a9e0",
          700: "#0a84c6",
          800: "#0670a8",
          900: "#065083",
        },
      },
      fontFamily: {
        // Same stack as SirisOS: native SF Pro on Apple devices, Inter everywhere else.
        sans: [
          "-apple-system",
          "BlinkMacSystemFont",
          "SF Pro Display",
          "SF Pro Text",
          "Inter Variable",
          "Inter",
          "Segoe UI",
          "Roboto",
          "system-ui",
          "sans-serif",
        ],
      },
      boxShadow: {
        glow: "0 0 18px rgba(95, 211, 255, 0.35)",
      },
    },
  },
  plugins: [],
};
