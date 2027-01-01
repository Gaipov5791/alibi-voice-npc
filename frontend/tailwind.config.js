/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#0b0e14",
        panel: "#121722",
        line: "#2a3142",
        amber: "#d4a24c",
        paper: "#e8e0d0",
        mute: "#9a917f",
        blood: "#c4453c",
        exposed: "#3d9a6a",
      },
      fontFamily: {
        serif: ["Libre Baskerville", "Georgia", "serif"],
        mono: ["IBM Plex Mono", "ui-monospace", "monospace"],
      },
      boxShadow: {
        lamp: "0 0 40px rgba(212, 162, 76, 0.12)",
      },
    },
  },
  plugins: [],
};
