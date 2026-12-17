import type { Config } from "tailwindcss";
import forms from "@tailwindcss/forms";

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#172033",
        canvas: "#f6f7fb",
        accent: "#6658d3",
      },
    },
  },
  plugins: [forms],
} satisfies Config;

