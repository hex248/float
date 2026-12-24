import tailwind from "bun-plugin-tailwind";

const result = await Bun.build({
  entrypoints: ["src/cli/main.ts"],
  compile: { outfile: "dist/flo" },
  plugins: [tailwind],
  publicPath: "/",
  minify: true,
});
for (const log of result.logs) console.error(log);
if (!result.success) process.exit(1);
console.log("built dist/flo");
