function validateJwtSecret(secret = process.env.JWT_SECRET) {
  const isConfigured = typeof secret === "string" && secret.length > 0;
  const hasMinimumLength = isConfigured && Buffer.byteLength(secret, "utf8") >= 32;
  const hasCharacterVariety = isConfigured && new Set(secret).size >= 16;

  if (!isConfigured || !hasMinimumLength || !hasCharacterVariety) {
    throw new Error("JWT_SECRET must be set to a strong value of at least 32 bytes with sufficient character variety");
  }
}

module.exports = { validateJwtSecret };
