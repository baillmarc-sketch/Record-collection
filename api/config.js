// Public client config. The anon key is public by design; RLS does the protecting.
export default function handler(req, res) {
  const url = process.env.SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY;
  res.setHeader('Cache-Control', 'public, max-age=300');
  if (!url || !anon) return res.status(200).json({ demo: true });
  res.status(200).json({ supabaseUrl: url, supabaseAnonKey: anon, discogsUser: process.env.DISCOGS_USERNAME || null });
}
