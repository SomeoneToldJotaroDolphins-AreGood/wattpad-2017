/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./app/**/*.{ts,tsx}", "./src/**/*.{ts,tsx}"],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      colors: {
        brand: {
          orange: "#FF500A",
          orangePressed: "#E04305",
        },
        completed: "#00B2B2",
        ao3: "#990000",
        surface: {
          primary: "#FFFFFF",
          band: "#F2F2F2",
          canvas: "#FAFAFA",
        },
        border: {
          hairline: "#E5E5E5",
        },
        ink: {
          primary: "#222222",
          secondary: "#6F6F6F",
          muted: "#9B9B9B",
        },
      },
      borderRadius: {
        cover: "2px",
        chip: "3px",
        btn: "4px",
      },
    },
  },
  plugins: [],
};
