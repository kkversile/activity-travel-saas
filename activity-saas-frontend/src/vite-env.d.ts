interface ImportMetaEnv {
  readonly VITE_APPROVED_PROFILE?: string;
  readonly BASE_URL: string;
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_VOYA_RELEASE_ID?: string;
  readonly VITE_DEMO_VENDOR_EMAIL?: string;
  readonly VITE_DEMO_VENDOR_PASSWORD?: string;
  readonly VITE_DEMO_SUPER_ADMIN_EMAIL?: string;
  readonly VITE_DEMO_SUPER_ADMIN_PASSWORD?: string;
  readonly VITE_DEMO_ADMIN_EMAIL?: string;
  readonly VITE_DEMO_ADMIN_PASSWORD?: string;
  readonly VITE_DEMO_AGENT_EMAIL?: string;
  readonly VITE_DEMO_AGENT_PASSWORD?: string;
  readonly PROD: boolean;
}
interface ImportMeta { readonly env: ImportMetaEnv }

declare module '*.png' {
  const source: string;
  export default source;
}

declare module '*.webp' {
  const source: string;
  export default source;
}

declare module '*.jpg' {
  const source: string;
  export default source;
}

declare module '*.mp4' {
  const source: string;
  export default source;
}

declare module '*.wasm?url&no-inline' {
  const source: string;
  export default source;
}
