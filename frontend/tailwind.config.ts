import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        paper: "#FAFAFA",
        surface: "#FFFFFF",
        hairline: "#E5E5E5",
        ink: "#181818",
        muted: "#6A6A6A",
        signal: "#D9381E",
      },
      fontFamily: {
        sans: ["var(--font-geist-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-geist-mono)", "ui-monospace", "monospace"],
      },
      spacing: {
        grid: "4px",
      },
      maxWidth: {
        page: "1120px",
      },
      borderRadius: {
        card: "16px",
        panel: "20px",
        dialog: "32px",
      },
    },
  },
  plugins: [],
};

export default config;
