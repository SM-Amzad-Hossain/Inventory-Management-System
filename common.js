const { createClient } = supabase;
const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// Login na thakle login page e pathiye dibe
async function requireLogin() {
  const { data } = await db.auth.getSession();
  if (!data.session) {
    window.location.href = "index.html";
  }
}

async function logout() {
  await db.auth.signOut();
  window.location.href = "index.html";
}

// Element dhora shohoj korar jonno
const $ = (id) => document.getElementById(id);

// HTML injection (XSS) theke bachar jonno
function esc(text) {
  const div = document.createElement("div");
  div.textContent = text ?? "";
  return div.innerHTML;
}