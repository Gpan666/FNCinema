/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["MiSans", "Microsoft YaHei", "PingFang SC", "sans-serif"],
      },
      gridTemplateColumns: {
        "fill-180": "repeat(auto-fill, minmax(180px, 1fr))",
      },
    },
  },
  plugins: [],
};
