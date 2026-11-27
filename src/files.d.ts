/** A file imported `with { type: "file" }` is built into the binary by Bun, and its path is under
 *  `/$bunfs/` once compiled. */

declare module "*.bin" {
  const path: string;
  export default path;
}
