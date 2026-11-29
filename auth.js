import { auth, db, authReady } from './store.js';
import { onAuthStateChanged, getIdTokenResult, GoogleAuthProvider, FacebookAuthProvider, OAuthProvider, signInWithPopup, signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail, signOut } from 'https://www.gstatic.com/firebasejs/9.6.1/firebase-auth.js';
import { collection, query, where, getDocs } from 'https://www.gstatic.com/firebasejs/9.6.1/firebase-firestore.js';

function rememberUser(user) {
  try {
    if (user) localStorage.setItem('mammothUser', JSON.stringify({ uid: user.uid, displayName: user.displayName || user.email?.split('@')[0], email: user.email, provider: user.providerData?.[0]?.providerId || 'password' }));
    else localStorage.removeItem('mammothUser');
  } catch (error) { console.warn('Sign-in display could not be cached.', error); }
  window.dispatchEvent(new CustomEvent('mammoth-auth-changed', { detail: user ? getCurrentUser() : null }));
}

export function getCurrentUser() {
  return auth.currentUser;
}

export function watchUser(callback) {
  return onAuthStateChanged(auth, user => { rememberUser(user); callback(user || null); });
}

export async function signInEmail(email, password, create = false) {
  if (!auth) throw new Error('Firebase Authentication is unavailable. Please try again shortly.');
  const result = create ? await createUserWithEmailAndPassword(auth, email, password) : await signInWithEmailAndPassword(auth, email, password);
  rememberUser(result.user);
  return result.user;
}

// Same response whether or not an account exists, so the form cannot enumerate customers.
export const PASSWORD_RESET_SENT = 'If an account uses that email, a password reset link is on its way. Check your inbox and spam folder.';
const RESET_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export async function requestPasswordReset(email) {
  const address = String(email ?? '').trim();
  if (address.length > 254 || !RESET_EMAIL.test(address)) throw new Error('Enter the email address you use to sign in, then choose Forgot password.');
  if (!auth) throw new Error('Firebase Authentication is unavailable. Please try again shortly.');
  try {
    await sendPasswordResetEmail(auth, address);
  } catch (error) {
    const code = String(error?.code || '');
    if (code === 'auth/invalid-email') throw new Error('Enter a valid email address.');
    if (code === 'auth/too-many-requests') throw new Error('Too many reset requests. Please wait a few minutes and try again.');
    if (code === 'auth/network-request-failed') throw new Error('Could not reach the sign-in service. Check your connection and try again.');
    if (code !== 'auth/user-not-found') throw new Error('Password reset is unavailable right now. Please try again shortly.');
  }
  return PASSWORD_RESET_SENT;
}

export async function signInProvider(providerName) {
  if (!auth) throw new Error('Firebase Authentication is unavailable. Please try again shortly.');
  const provider = providerName === 'google' ? new GoogleAuthProvider() : providerName === 'facebook' ? new FacebookAuthProvider() : new OAuthProvider('apple.com');
  const result = await signInWithPopup(auth, provider);
  rememberUser(result.user);
  return result.user;
}

export async function logout() {
  if (auth) await signOut(auth);
  rememberUser(null);
}

export async function getUserOrders(user = getCurrentUser()) {
  await authReady;
  if (!auth.currentUser || !user?.uid || user.uid !== auth.currentUser.uid) return [];
  const uid = user.uid;
  if (db) {
    try {
      const snapshot = await getDocs(query(collection(db, 'orders'), where('customerUid', '==', uid)));
      if (!snapshot.empty) return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    } catch (error) { console.warn('Could not load Firestore order history; showing local history.', error); }
  }
  let local = [];
  try { const saved = JSON.parse(localStorage.getItem('mammothOrders') || '[]'); if (Array.isArray(saved)) local = saved; } catch { /* A damaged local receipt is not an order-history outage. */ }
  return local
    // Guest receipt access stays capability-bound; an email is not account ownership.
    .filter(order => order?.customerUid === uid)
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
}

export async function getAllOrders() {
  await authReady;
  if (!await isAdmin()) throw new Error('Admin access required.');
  const snapshot = await getDocs(collection(db, 'orders'));
  return snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }));
}

export async function isAdmin(user = getCurrentUser()) {
  if (!user) return false;
  const token = await getIdTokenResult(user);
  return token.claims.admin === true;
}
