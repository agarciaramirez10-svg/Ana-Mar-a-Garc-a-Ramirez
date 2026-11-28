// Configurazione della sincronizzazione tra i vostri telefoni.
//
// Finché questi due valori sono vuoti l'app funziona in modalità "solo questo
// telefono": tutto viene salvato sul dispositivo, ma non viene condiviso.
//
// Per attivare la condivisione crea un progetto gratuito su https://supabase.com
// (vedi README.md) e incolla qui "Project URL" e "anon public key".
// La anon key è pensata per stare nel codice dell'app: i dati sono protetti
// dalle regole di sicurezza definite in supabase/schema.sql.
export const CONFIG = {
  supabaseUrl: 'https://lrnuphvyoqfyeloyftpw.supabase.co',
  // chiave "publishable": è fatta per stare nell'app, i dati li proteggono le regole RLS
  supabaseAnonKey: 'sb_publishable_xI7sPf_1gffgbVVZ7C9enw_QE9YvRJZ',
};
