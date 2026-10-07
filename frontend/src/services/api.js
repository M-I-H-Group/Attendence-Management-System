import axios from 'axios';

const api = axios.create({
  baseURL: '/api',
  headers: { 'Content-Type': 'application/json' },
  timeout: 60000,
  withCredentials: true,
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const requestUrl = String(error.config?.url || '');
    if (
      error.response?.status === 401 &&
      !requestUrl.startsWith('/auth/')
    ) {
      window.dispatchEvent(new Event('ams:auth-required'));
    }
    return Promise.reject(error);
  }
);

export default api;
