// No authentication required - single company system (MIH Group Pvt Ltd)
function authenticate(req, res, next) { next(); }
function authorize() { return (req, res, next) => { next(); }; }
function requirePermission() { return (req, res, next) => { next(); }; }
function resolveTenant(req, res, next) { next(); }
function requireOrg(req, res, next) { next(); }

module.exports = { authenticate, authorize, requirePermission, resolveTenant, requireOrg };
