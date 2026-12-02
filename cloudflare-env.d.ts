declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    KNOWLEDGE_FILES?: R2Bucket;
    ASSETS: Fetcher;
  }
}
