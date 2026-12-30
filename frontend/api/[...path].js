export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.status(503).json({
    ok: false,
    code: 'AMS_BUSINESS_API_UNAVAILABLE',
    error: 'The attendance data service is not connected to this deployment. Authentication is available, but business data APIs are not yet deployed.',
  });
}
