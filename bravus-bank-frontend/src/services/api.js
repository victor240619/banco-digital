import axios from 'axios';
import {
  BRAVUS_PRODUCTION_API_URL,
  MOBILE_APP_API_URL,
  getAppClientChannel,
  getAppClientHeader,
  isMobileApp,
} from '../lib/appChannel';
import { createAuthSessionStore } from '../lib/authSessionStore';

const resolveApiUrl = () => {
  if (import.meta.env.VITE_API_URL) return import.meta.env.VITE_API_URL;
  if (typeof window === 'undefined') return 'http://localhost:9000/api';
  if (isMobileApp()) return MOBILE_APP_API_URL;

  const { hostname } = window.location;
  if (hostname === '127.0.0.1') return 'http://127.0.0.1:9000/api';
  if (hostname === 'localhost') return 'http://localhost:9000/api';

  return BRAVUS_PRODUCTION_API_URL;
};

const API_URL = resolveApiUrl();
const authSession = createAuthSessionStore({
  isNative: isMobileApp,
  getPersistentStorage: () => (typeof window !== 'undefined' ? window.localStorage : null),
  getTransientStorage: () => (typeof window !== 'undefined' ? window.sessionStorage : null),
});

const api = axios.create({
  baseURL: API_URL,
  headers: { 'Content-Type': 'application/json' },
  timeout: 20000,
});

// Endpoints públicos — não devem receber Authorization (token velho gera 403)
const PUBLIC_PATHS = ['/auth/login', '/auth/register', '/auth/password-reset', '/auth/initial-password'];

// ====== Interceptors ======
api.interceptors.request.use(
  (config) => {
    const url = (config.url || '').replace(/^\/+/, '/');
    const isPublic = PUBLIC_PATHS.some((p) => url.startsWith(p));
    const appHeader = getAppClientHeader();
    if (appHeader) config.headers['X-Bravus-Client'] = appHeader;
    if (isPublic) {
      // garante que NUNCA enviamos token em endpoints públicos
      if (config.headers && config.headers.Authorization) delete config.headers.Authorization;
    } else {
      const token = authSession.getToken();
      if (token) config.headers.Authorization = `Bearer ${token}`;
    }
    if (window.setGlobalLoading) window.setGlobalLoading(true);
    return config;
  },
  (error) => {
    if (window.setGlobalLoading) window.setGlobalLoading(false);
    return Promise.reject(error);
  }
);

api.interceptors.response.use(
  (response) => {
    if (window.setGlobalLoading) window.setGlobalLoading(false);
    if (/text\/html/i.test(response.headers?.['content-type']) ||
        (typeof response.data === 'string' && /^\s*</.test(response.data))) {
      throw new Error('API_UNAVAILABLE');
    }
    return response;
  },
  (error) => {
    if (window.setGlobalLoading) window.setGlobalLoading(false);

    const status = error?.response?.status;
    const url = (error?.config?.url || '');
    const isPublic = PUBLIC_PATHS.some((p) => url.includes(p));
    const body = error?.response?.data;
    if (/text\/html/i.test(error?.response?.headers?.['content-type']) ||
        (typeof body === 'string' && /^\s*(<|Site unavailable)/i.test(body))) {
      return Promise.reject(new Error('API_UNAVAILABLE'));
    }

    // Somente 401 encerra a sessao. Um 403 pertence ao modulo/acao negada
    // e nao pode expulsar o usuario das demais funcoes autorizadas.
    if (status === 401 && !isPublic) {
      const onAuthPage = ['/login', '/register'].some((p) => window.location.pathname.startsWith(p));
      authSession.clear();
      if (!onAuthPage) window.location.href = '/login';
    }
    return Promise.reject(error);
  }
);

// ====== Auth ======
export const authService = {
  initializeForAppLaunch: () => authSession.initialize(),
  login: async (username, password) => {
    authSession.clear();
    const attemptVersion = authSession.getVersion();
    // A canonical production login took 121 seconds after inactivity.
    // Apply the grace period only to login; never replay financial requests.
    const { data } = await api.post('/auth/login', {
      username,
      password,
      clientChannel: getAppClientChannel(),
    }, { timeout: 180000 });
    if (typeof data?.token !== 'string' || !data.token.trim() || !Array.isArray(data.roles)) {
      throw new Error('API_UNAVAILABLE');
    }
    if (!authSession.set(data, { expectedVersion: attemptVersion })) {
      await revokeServerSession(data.token, { reason: 'APP_BACKGROUND', keepalive: true });
      throw new Error('A tentativa de login foi encerrada porque o aplicativo saiu do primeiro plano. Entre novamente.');
    }
    return data;
  },
  completeInitialPassword: async (initialPasswordChangeToken, newPassword) => {
    const attemptVersion = authSession.getVersion();
    const { data } = await api.post('/auth/initial-password/complete', {
      initialPasswordChangeToken,
      newPassword,
      clientChannel: getAppClientChannel(),
    });
    if (!data?.token) throw new Error('Troca concluida sem sessao valida. Entre novamente.');
    if (!authSession.set(data, { expectedVersion: attemptVersion })) {
      await revokeServerSession(data.token, { reason: 'APP_BACKGROUND', keepalive: true });
      throw new Error('A sessão foi encerrada porque o aplicativo saiu do primeiro plano. Entre novamente.');
    }
    return data;
  },
  checkRegistration: async (registrationData) => {
    const { data } = await api.post('/auth/register/availability', {
      ...registrationData,
      clientChannel: getAppClientChannel(),
    });
    return data;
  },
  verifyRegistrationFace: async (registrationData) => {
    const { data } = await api.post('/auth/register/face-check', {
      ...registrationData,
      clientChannel: getAppClientChannel(),
    });
    return data;
  },
  register: async (userData) => {
    const appHeader = getAppClientHeader();
    const { data } = await api.post(
      '/auth/register',
      {
        ...userData,
        clientChannel: getAppClientChannel(),
      },
      appHeader
        ? { headers: { 'X-Bravus-Client': appHeader } }
        : undefined
    );
    return data;
  },
  logout: async ({ reason = 'MANUAL', keepalive = false } = {}) => {
    const token = authSession.getToken();
    let serverRevoked = !token;
    authSession.clear();
    try {
      if (token) serverRevoked = await revokeServerSession(token, { reason, keepalive });
    } catch {
      serverRevoked = false;
    }
    return { serverRevoked };
  },
  getCurrentUser: () => authSession.getUser(),
  updateCurrentUser: (patch) => authSession.updateUser(patch),
  isAuthenticated: () => !!authSession.getToken(),
  hasRole: (role) => {
    const u = authService.getCurrentUser();
    return !!(u && u.roles && u.roles.includes(role));
  },
  changePassword: async (payload) => {
    const attemptVersion = authSession.getVersion();
    const { data } = await api.post('/user/password/change', payload);
    if (!data?.token) throw new Error('Troca concluida sem sessao valida. Entre novamente.');
    if (!authSession.set(data, { expectedVersion: attemptVersion })) {
      authSession.clear();
      throw new Error('A senha foi alterada, mas a sessão local não pôde ser renovada. Entre novamente.');
    }
    return data;
  },
};

// ====== User ======
export const userService = {
  getDashboard: () => api.get('/user/dashboard'),
  getProfile: () => api.get('/user/profile'),
  getMe: () => api.get('/user/me'),
  getBalance: () => api.get('/user/balance'),
  getTransactions: () => api.get('/user/transactions'),
  changePassword: (payload) => authService.changePassword(payload),
  verifyIdentityFace: (faceImage) => api.post('/user/kyc/face-check', {
    faceImage,
    biometricChallenge: 'FACE_CAMERA_CAPTURE_V1',
  }),
  submitIdentityEvidence: (evidence, idempotencyKey) => api.post('/user/kyc/enroll', evidence, {
    headers: { 'Idempotency-Key': idempotencyKey },
  }),
  getCreditSummary: () => api.get('/credit/summary'),
  getExternalTransfers: (limit = 20) => api.get(`/user/external-transfers?limit=${limit}`),
  getExternalTransferReceipt: (orderId) => api.get(`/user/external-transfers/${orderId}/receipt`),
  resolveTransferDestination: (destination) =>
    api.get(`/user/transfer/resolve?destination=${encodeURIComponent(destination)}`),
  deposit: (amount, description) =>
    api.post('/user/deposit', { type: 'DEPOSIT', amount, description }),
  createPixDeposit: (amountCentavos, description, idempotencyKey) =>
    api.post('/payments/mp/orders/pix', { amountCentavos, description }, {
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
  withdraw: (amount, description) =>
    api.post('/user/withdraw', { type: 'WITHDRAWAL', amount, description }),
  transfer: (amount, destinationAccount, description, idempotencyKey) =>
    api.post('/user/transfer', {
      type: 'TRANSFER_OUT', amount, destinationAccount, description,
    }, {
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
  externalTransfer: (payload, idempotencyKey) => api.post('/user/external-transfers', payload, {
    headers: { 'Idempotency-Key': idempotencyKey },
  }),
};

async function revokeServerSession(token, { reason = 'MANUAL', keepalive = false } = {}) {
  if (!token) return true;
  const appHeader = getAppClientHeader();
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
  if (appHeader) headers['X-Bravus-Client'] = appHeader;
  if (keepalive && typeof fetch === 'function') {
    const response = await fetch(`${API_URL}/auth/logout`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ reason }),
      keepalive: true,
    });
    return response.ok;
  }
  await api.post('/auth/logout', { reason }, { headers });
  return true;
}

export const passwordResetService = {
  start: (payload) => api.post('/auth/password-reset/start', payload),
  submitFace: (payload) => api.post('/auth/password-reset/face', payload),
  status: (payload) => api.post('/auth/password-reset/status', payload),
  complete: (payload) => api.post('/auth/password-reset/complete', payload),
};

// ====== Admin ======
export const adminService = {
  getDashboard: () => api.get('/admin/dashboard'),
  getAllUsers: () => api.get('/admin/users'),
  getAccountRequests: () => api.get('/admin/account-requests'),
  getAccountRequestEvidence: (requestId) => api.get(`/admin/account-requests/${encodeURIComponent(requestId)}/evidence`),
  provisionAccount: (payload, idempotencyKey) => api.post('/admin/accounts/provision', payload, {
    headers: { 'Idempotency-Key': idempotencyKey },
  }),
  getUserAccount: (username) => api.get(`/admin/users/${encodeURIComponent(username)}`),
  updateUserProfile: (username, payload, idempotencyKey) => api.put(
    `/admin/users/${encodeURIComponent(username)}/profile`, payload,
    { headers: { 'Idempotency-Key': idempotencyKey } },
  ),
  blockUser: (username, reason, idempotencyKey) => api.post(
    `/admin/users/${encodeURIComponent(username)}/block`, { reason },
    { headers: { 'Idempotency-Key': idempotencyKey } },
  ),
  unblockUser: (username, reason, idempotencyKey) => api.post(
    `/admin/users/${encodeURIComponent(username)}/unblock`, { reason },
    { headers: { 'Idempotency-Key': idempotencyKey } },
  ),
  placeBalanceHold: (username, payload, idempotencyKey) => api.post(
    `/admin/users/${encodeURIComponent(username)}/holds`, payload,
    { headers: { 'Idempotency-Key': idempotencyKey } },
  ),
  releaseBalanceHold: (username, holdId, reason, idempotencyKey) => api.post(
    `/admin/users/${encodeURIComponent(username)}/holds/${encodeURIComponent(holdId)}/release`, { reason },
    { headers: { 'Idempotency-Key': idempotencyKey } },
  ),
  resetUserPassword: (username, payload, idempotencyKey) => api.post(
    `/admin/users/${encodeURIComponent(username)}/password-reset`, payload,
    { headers: { 'Idempotency-Key': idempotencyKey } },
  ),
  getAllTransactions: () => api.get('/admin/transactions'),
};

// ====== Ledger / Contabilidade (admin) ======
export const ledgerAdminService = {
  balanceSheet: () => api.get('/admin/ledger/balance-sheet'),
  validateChain: () => api.get('/admin/ledger/validate-chain'),
  entries: (page = 0, size = 50) =>
    api.get(`/admin/ledger/entries?page=${page}&size=${size}`),
  grantsByUser: (userId) => api.get(`/admin/ledger/credit/by-user/${userId}`),
  grantCredit: (payload) => api.post('/admin/ledger/credit/grant', payload),
  issueCredit: (payload, idempotencyKey) => api.post('/admin/ledger/credit/issue', payload, {
    headers: { 'Idempotency-Key': idempotencyKey },
  }),
  releaseCredit: (grantId, idempotencyKey) => api.post(`/admin/ledger/credit/${grantId}/release`, {}, {
    headers: { 'Idempotency-Key': idempotencyKey },
  }),
};

export const passwordResetAdminService = {
  pending: () => api.get('/admin/password-reset/requests'),
  evidence: (requestId) => api.get(`/admin/password-reset/requests/${requestId}/evidence`),
  approve: (requestId, reason) => api.post(`/admin/password-reset/requests/${requestId}/approve`, { reason }),
  reject: (requestId, reason) => api.post(`/admin/password-reset/requests/${requestId}/reject`, { reason }),
};

export const kycAdminService = {
  pending: () => api.get('/admin/kyc/pending'),
  evidence: (username) => api.get(`/admin/kyc/${encodeURIComponent(username)}/evidence`),
  approve: (username, reason) => api.post(`/admin/kyc/${encodeURIComponent(username)}/approve`, { reason }),
  reject: (username, reason) => api.post(`/admin/kyc/${encodeURIComponent(username)}/reject`, { reason }),
};

export const analysisService = {
  analyzeDocument: (payload) => api.post('/admin/analysis/document', payload),
  recentDocuments: (limit = 20) => api.get(`/admin/analysis/document?limit=${limit}`),
};

export const externalTransferService = {
  submit: (payload, idempotencyKey) => api.post('/admin/ledger/external-transfers', payload, {
    headers: { 'Idempotency-Key': idempotencyKey },
  }),
  recent: (limit = 20) => api.get(`/admin/ledger/external-transfers?limit=${limit}`),
};

export const globalRailService = {
  participants: () => api.get('/admin/global-rail/participants'),
  createParticipant: (payload) => api.post('/admin/global-rail/participants', payload),
  confirmTransfer: (orderId, payload) => api.post(`/admin/global-rail/transfers/${orderId}/confirm`, payload),
};

export const caymanRailService = {
  config: () => api.get('/admin/cayman-rail/config'),
  updateConfig: (payload) => api.put('/admin/cayman-rail/config', payload),
  readiness: () => api.get('/admin/cayman-rail/readiness'),
  participants: () => api.get('/admin/cayman-rail/participants'),
  createParticipant: (payload) => api.post('/admin/cayman-rail/participants', payload),
  instructions: (limit = 20) => api.get(`/admin/cayman-rail/instructions?limit=${limit}`),
  submitInstruction: (payload) => api.post('/admin/cayman-rail/instructions', payload),
};

export const unifiedSearchService = {
  search: (payload) => api.post('/admin/search/unified', payload),
};

export default api;
