// Side-effect stylesheets (src/global.css) and CSS modules. TypeScript does not
// know about either unless they are declared. The bundler still loads the files.
declare module '*.css' {
  const classes: { readonly [className: string]: string };
  export default classes;
}

declare module '*.module.css' {
  const classes: { readonly [className: string]: string };
  export default classes;
}

declare module '@/global.css';
