const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const http = require("node:http");
const crypto = require("node:crypto");
const express = require("express");
const jwt = require("jsonwebtoken");
const test = require("node:test");

const SERVER_DIR = path.resolve(__dirname, "..");
const User = require("../models/User");
const authRoutes = require("../routes/authRoutes");
const { protect, authorizeRoles } = require("../middleware/authMiddleware");
const { errorHandler } = require("../middleware/errorMiddleware");
const generateToken = require("../utils/generateToken");
const { validateJwtSecret } = require("../config/security");

const TEST_SECRET = crypto.randomBytes(48).toString("base64url");
process.env.JWT_SECRET = TEST_SECRET;

function createUser(id, role, password) {
  return {
    _id: id,
    name: id,
    email: `${id}@example.test`,
    role,
    async matchPassword(value) {
      return value === password;
    },
    toSafeObject() {
      return { id: this._id, name: this.name, email: this.email, role: this.role };
    },
  };
}

function userQuery(user) {
  return {
    then(resolve, reject) {
      return Promise.resolve(user).then(resolve, reject);
    },
    select() {
      return Promise.resolve(user);
    },
  };
}

test("authentication hardening", async (t) => {
  const originalFindOne = User.findOne;
  const originalFindById = User.findById;
  const originalCreate = User.create;
  const previousSecret = process.env.JWT_SECRET;
  const users = new Map();
  users.set("seeker@example.test", createUser("seeker", "jobSeeker", "correct-password"));
  users.set("recruiter@example.test", createUser("recruiter", "recruiter", "correct-password"));
  let server;

  t.after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    User.findOne = originalFindOne;
    User.findById = originalFindById;
    User.create = originalCreate;
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });

  User.findOne = ({ email }) => userQuery(users.get(email) || null);
  User.findById = async (id) => [...users.values()].find((user) => user._id === String(id)) || null;
  User.create = async (input) => {
    const user = createUser(`user-${users.size}`, input.role, input.password);
    user.name = input.name;
    user.email = input.email;
    users.set(input.email, user);
    return user;
  };

  const app = express();
  app.set("trust proxy", "loopback");
  app.use(express.json());
  app.use("/api/auth", authRoutes);
  app.get("/protected", protect, (req, res) => res.json({ success: true, role: req.user.role }));
  app.get("/recruiter-only", protect, authorizeRoles("recruiter"), (_req, res) => {
    res.json({ success: true });
  });
  app.use((error, req, res, next) => errorHandler(error, req, res, next));
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const request = (route, options = {}, ip = "198.51.100.10") =>
    fetch(`${baseUrl}${route}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For": ip,
        ...(options.headers || {}),
      },
    });

  await t.test("rejects missing and weak JWT secrets without revealing values", () => {
    assert.throws(() => validateJwtSecret(""), /JWT_SECRET must be set/);
    assert.throws(() => validateJwtSecret("a".repeat(48)), /JWT_SECRET must be set/);
    assert.doesNotThrow(() => validateJwtSecret(TEST_SECRET));

    for (const secret of ["", "weak-test-secret-with-no-variety"] ) {
      const result = spawnSync(process.execPath, ["server.js"], {
        cwd: SERVER_DIR,
        encoding: "utf8",
        timeout: 5000,
        env: {
          ...process.env,
          JWT_SECRET: secret,
          MONGODB_URI: "mongodb://127.0.0.1:1/auth-test",
        },
      });
      const output = `${result.stdout || ""}${result.stderr || ""}`;
      assert.equal(result.status, 1);
      assert.match(output, /JWT_SECRET must be set/);
      if (secret) assert.equal(output.includes(secret), false);
      assert.equal(output.includes("mongodb://"), false);
    }
  });

  await t.test("valid and invalid credentials retain the login contract", async () => {
    const invalid = await request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: "seeker@example.test", password: "incorrect" }),
    }, "198.51.100.20");
    assert.equal(invalid.status, 401);
    assert.equal((await invalid.json()).message, "Invalid email or password");

    const valid = await request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: "seeker@example.test", password: "correct-password" }),
    }, "198.51.100.21");
    assert.equal(valid.status, 200);
    const body = await valid.json();
    assert.equal(body.success, true);
    assert.equal(body.user.role, "jobSeeker");
    const decoded = jwt.decode(body.token);
    assert.equal(decoded.id, "seeker");
    assert.ok(decoded.exp > decoded.iat);
    assert.equal(jwt.decode(generateToken("seeker")).id, "seeker");
  });

  await t.test("registration preserves both existing user roles", async () => {
    for (const [index, role] of ["seeker", "recruiter"].entries()) {
      const response = await request("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({
          name: `New User ${index}`,
          email: `new-${index}@example.test`,
          password: "long-enough-password",
          role,
        }),
      }, `198.51.100.${30 + index}`);
      assert.equal(response.status, 201);
      const body = await response.json();
      assert.equal(body.user.role, role === "seeker" ? "jobSeeker" : "recruiter");
    }
  });

  await t.test("limits failed login attempts but does not count successful logins", async () => {
    const ip = "198.51.100.40";
    for (let attempt = 0; attempt < 11; attempt += 1) {
      const response = await request("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: "seeker@example.test", password: "incorrect" }),
      }, ip);
      assert.equal(response.status, attempt < 10 ? 401 : 429);
    }

    const successIp = "198.51.100.41";
    for (let attempt = 0; attempt < 11; attempt += 1) {
      const response = await request("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: "seeker@example.test", password: "correct-password" }),
      }, successIp);
      assert.equal(response.status, 200);
    }
  });

  await t.test("limits registration attempts per IP", async () => {
    const ip = "198.51.100.50";
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const response = await request("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({
          name: `Registered ${attempt}`,
          email: `registered-${attempt}@example.test`,
          password: "long-enough-password",
          role: "recruiter",
        }),
      }, ip);
      assert.equal(response.status, attempt < 5 ? 201 : 429);
    }
  });

  await t.test("verifies JWT expiration and keeps protected role checks", async () => {
    const validToken = generateToken("seeker");
    const protectedResponse = await request("/protected", {
      headers: { Authorization: `Bearer ${validToken}` },
    }, "198.51.100.60");
    assert.equal(protectedResponse.status, 200);
    assert.equal((await protectedResponse.json()).role, "jobSeeker");

    const seekerRoleResponse = await request("/recruiter-only", {
      headers: { Authorization: `Bearer ${validToken}` },
    }, "198.51.100.61");
    assert.equal(seekerRoleResponse.status, 403);

    const recruiterToken = generateToken("recruiter");
    assert.equal((await request("/recruiter-only", {
      headers: { Authorization: `Bearer ${recruiterToken}` },
    }, "198.51.100.62")).status, 200);

    const expiredToken = jwt.sign({ id: "seeker" }, TEST_SECRET, {
      algorithm: "HS256",
      expiresIn: -1,
    });
    const expiredResponse = await request("/protected", {
      headers: { Authorization: `Bearer ${expiredToken}` },
    }, "198.51.100.63");
    assert.equal(expiredResponse.status, 401);
    assert.equal((await expiredResponse.json()).message, "Token expired");

    const wrongAlgorithm = jwt.sign({ id: "seeker" }, TEST_SECRET, { algorithm: "HS512" });
    assert.equal((await request("/protected", {
      headers: { Authorization: `Bearer ${wrongAlgorithm}` },
    }, "198.51.100.64")).status, 401);
  });
});
