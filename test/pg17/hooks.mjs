const shim = new URL('./pglite.mjs', import.meta.url).href;
export async function resolve(specifier, context, next) {
  if (specifier === '@electric-sql/pglite') return { url: shim, shortCircuit: true };
  return next(specifier, context);
}
