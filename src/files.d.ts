/** A file Bun builds into rex-docx, imported `with { type: "file" }`: its path, under /$bunfs/ once compiled. */
declare module "*.bin" {
  const path: string;
  export default path;
}
