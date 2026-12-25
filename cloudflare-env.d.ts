declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    TRUST_SITES_AUTH?: string;
    BUCKET?: R2Bucket;
  }
}
