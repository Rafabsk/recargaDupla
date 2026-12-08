/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** URL pública da API. Vazio: mesma origem do painel. */
  readonly VITE_API_URL?: string;
}
