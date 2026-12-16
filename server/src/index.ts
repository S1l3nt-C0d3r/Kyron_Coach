import express from "express";
import cors from "cors";
import "dotenv/config";
import { timingSafeEqual, randomUUID, randomBytes, createHash } from "node:crypto";

import { getCompetitions } from "./store";
import { runIngestion } from "./ingestion";
import integrationsRouter from "./integrations";
import appStateRouter from "./appState";
import { db, closeDatabase } from "./database";
import { hashPassword, verifyPassword, issueCoachToken, requireCoachAuth, newCoachId, safeCoachSummary } from "./auth";

const app = express();
app.set("trust proxy", 1); // Render terminates TLS at one trusted reverse proxy.
const PORT = Number(process.env.PORT || 4000);

// The database module owns the single process-wide SQLite connection and schema setup.
// DATA_DIR is resolved centrally so Render persistent disks are respected.

const configuredOrigins = (process.env.CORS_VALUE || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

if (process.env.NODE_ENV === "production" && configuredOrigins.length === 0) {
  throw new Error("CORS_VALUE must contain the exact production frontend origin(s).");
}

app.disable("x-powered-by");
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (process.env.NODE_ENV === "production") res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  next();
});
app.use(cors({
  origin(origin, callback) {
    if (!origin) return callback(null, true); // server-to-server and health probes
    const developmentOrigins = ["http://localhost:5173", "http://127.0.0.1:5173"];
    const allowed = configuredOrigins.length ? configuredOrigins : developmentOrigins;
    if (allowed.includes(origin)) return callback(null, true);
    return callback(new Error("Origin is not allowed by CORS."));
  },
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Request-Id"],
}));
app.use(express.json({ limit: "1mb" }));

// Small in-process limiter for the single-instance pilot deployment. If Kyron is
// horizontally scaled later, move this store to Redis/Upstash so limits are shared.
const authAttempts = new Map<string, { count: number; resetAt: number }>();
function authRateLimit(req: express.Request, res: express.Response, next: express.NextFunction) {
  const key = req.ip || req.socket.remoteAddress || "unknown";
  const now = Date.now();
  const current = authAttempts.get(key);
  if (authAttempts.size > 2000) {
    for (const [ip, attempt] of authAttempts) if (attempt.resetAt <= now) authAttempts.delete(ip);
  }
  if (!current || current.resetAt <= now) {
    authAttempts.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return next();
  }
  if (current.count >= 20) {
    res.setHeader("Retry-After", String(Math.ceil((current.resetAt - now) / 1000)));
    return res.status(429).json({ error: "Too many authentication attempts. Please try again later." });
  }
  current.count += 1;
  return next();
}
// Public competition catalogue and health remain unauthenticated. All coach workspace
// resources require a short-lived coach JWT and are filtered by its immutable coach ID.
app.use("/api/integrations", integrationsRouter);
app.use("/api/app-state", requireCoachAuth, appStateRouter);
app.use("/api/athletes", requireCoachAuth);

app.post("/api/auth/register", authRateLimit, async (req, res) => {
  const expectedSignupSecret = process.env.COACH_SIGNUP_SECRET || "local-dev-signup-code-change-me";
  const suppliedSignupSecret = typeof req.body?.signupCode === "string" ? req.body.signupCode : "";
  const expectedBytes = Buffer.from(expectedSignupSecret);
  const suppliedBytes = Buffer.from(suppliedSignupSecret);
  if (expectedBytes.length !== suppliedBytes.length || !timingSafeEqual(expectedBytes, suppliedBytes)) {
    return res.status(403).json({ error: "A valid coach invitation code is required to create an account." });
  }
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = req.body?.password;
  const phone = typeof req.body?.phone === "string" ? req.body.phone.trim().slice(0,30) : "";
  const discipline = typeof req.body?.discipline === "string" ? req.body.discipline.trim().slice(0,60) : "Boxing";
  const location = typeof req.body?.location === "string" ? req.body.location.trim().slice(0,120) : "";
  const experienceYears = Number(req.body?.experienceYears ?? 0);
  if (name.length < 2 || name.length > 120 || email.length > 254 || !/^\S+@\S+\.\S+$/.test(email) || typeof password !== "string" || password.length < 12 || password.length > 256 || phone.length < 7 || !location || !Number.isInteger(experienceYears) || experienceYears < 0 || experienceYears > 60) {
    return res.status(400).json({ error: "Provide a name, valid email, phone, location, experience (0–60 years) and password between 12 and 256 characters." });
  }
  try {
    let coachId = "";
    const passwordHash = await hashPassword(password);
    const tx = db.transaction(() => {
      const existingCount = (db.prepare("SELECT COUNT(*) AS count FROM coaches").get() as {count:number}).count;
      // Preserve the configured coach ID used by the current Akiles connector for the pilot owner.
      coachId = existingCount === 0 ? (process.env.KYRON_COACH_ID || "kyron-primary-coach") : newCoachId();
      db.prepare("INSERT INTO coaches(id,name,email,password_hash) VALUES(?,?,?,?)").run(coachId, name, email, passwordHash);
      db.prepare("INSERT INTO coach_passport_profiles(coach_id,discipline,experience_years,phone,location) VALUES(?,?,?,?,?) ON CONFLICT(coach_id) DO UPDATE SET discipline=excluded.discipline,experience_years=excluded.experience_years,phone=excluded.phone,location=excluded.location").run(coachId, discipline || "Boxing", experienceYears, phone, location);
      // Preserve pre-authentication pilot data for the first coach account only.
      if (existingCount === 0) {
        for (const table of ["athletes", "coach_notes", "training_sessions", "training_camps", "workout_logs"]) {
          db.prepare(`UPDATE ${table} SET owner_id=? WHERE owner_id='legacy'`).run(coachId);
        }
        for (const key of ["sessions", "camps", "workoutLogs"]) {
          db.prepare("UPDATE app_state SET state_key=? WHERE state_key=?").run(`coach:${coachId}:${key}`, key);
        }
      }
    });
    tx();
    const coach = { id: coachId, name, email };
    return res.status(201).json({ token: issueCoachToken(coachId), coach: safeCoachSummary(coach) });
  } catch (error: any) {
    if (error?.code === "SQLITE_CONSTRAINT_UNIQUE") return res.status(409).json({ error: "A coach account with this email already exists." });
    console.error("Coach registration failed:", error);
    return res.status(500).json({ error: "Could not create coach account." });
  }
});
app.post("/api/auth/login", authRateLimit, async (req, res) => {
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body?.password === "string" && req.body.password.length <= 256 ? req.body.password : "";
  const coach = db.prepare("SELECT id,name,email,password_hash FROM coaches WHERE email=? AND status='active'").get(email) as {id:string;name:string;email:string;password_hash:string}|undefined;
  if (!coach || !(await verifyPassword(password, coach.password_hash))) return res.status(401).json({ error: "Email or password is incorrect." });
  return res.json({ token: issueCoachToken(coach.id), coach: safeCoachSummary(coach) });
});
app.get("/api/auth/me", requireCoachAuth, (req, res) => {
  const coach = db.prepare("SELECT id,name,email FROM coaches WHERE id=?").get(req.coachId!) as {id:string;name:string;email:string}|undefined;
  if (!coach) return res.status(401).json({ error: "Coach account not found." });
  return res.json({ coach: safeCoachSummary(coach) });
});

/* =========================
   TYPES AND VALIDATION
========================= */

type AthleteInput = {
	name: string;
	age: number;
	weightClass: string;
	category: string;
	status?: "Active" | "Inactive";
	power: number;
	speed: number;
	endurance: number;
};

type AthleteRow = {
	id: string;
	name: string;
	age: number;
	weightClass: string;
	category: string;
	status: "Active" | "Inactive";
	power: number;
	speed: number;
	endurance: number;
	createdAt: string | null;
	updatedAt: string | null;
};

function isValidScore(value: unknown): value is number {
	return (
		typeof value === "number" &&
		Number.isFinite(value) &&
		value >= 0 &&
		value <= 10
	);
}

function isValidAthleteInput(value: unknown): value is AthleteInput {
	if (!value || typeof value !== "object") return false;

	const item = value as Record<string, unknown>;

	return (
		typeof item.name === "string" &&
		item.name.trim().length > 0 && item.name.trim().length <= 120 &&
		typeof item.age === "number" &&
		Number.isInteger(item.age) &&
		item.age > 0 && item.age <= 120 &&
		typeof item.weightClass === "string" &&
		item.weightClass.trim().length > 0 && item.weightClass.trim().length <= 40 &&
		typeof item.category === "string" &&
		item.category.trim().length > 0 && item.category.trim().length <= 60 &&
		(item.status === undefined ||
			item.status === "Active" ||
			item.status === "Inactive") &&
		isValidScore(item.power) &&
		isValidScore(item.speed) &&
		isValidScore(item.endurance)
	);
}

function getAthlete(id: string, coachId: string): AthleteRow | undefined {
	return db.prepare("SELECT * FROM athletes WHERE id = ? AND owner_id = ?").get(id, coachId) as
		| AthleteRow
		| undefined;
}

type CoachNoteRow = {
	id: string;
	athleteId: string;
	message: string;
	createdAt: string;
};

/* =========================
   COACH NOTES: HISTORY
========================= */

// Return the complete note history for one athlete, newest first.
app.get("/api/athletes/:id/notes", (req, res) => {
	try {
		if (!getAthlete(req.params.id, req.coachId!)) {
			return res.status(404).json({ error: "Athlete not found" });
		}

		const notes = db
			.prepare(
				`
      SELECT id, athleteId, message, createdAt
      FROM coach_notes
      WHERE athleteId = ? AND owner_id = ?
      ORDER BY createdAt DESC, rowid DESC
    `,
			)
			.all(req.params.id, req.coachId!) as CoachNoteRow[];

		return res.json(notes);
	} catch (error) {
		console.error("Failed to load coach notes:", error);
		return res.status(500).json({ error: "Failed to load coach notes" });
	}
});

// Save each note as a separate, timestamped history entry.
app.post("/api/athletes/:id/notes", (req, res) => {
	const athleteId = req.params.id;
	const message =
		typeof req.body?.message === "string" ? req.body.message.trim() : "";

	if (!message || message.length > 10000) {
		return res
			.status(400)
			.json({ error: "A note between 1 and 10000 characters is required." });
	}

	if (!getAthlete(athleteId, req.coachId!)) {
		return res.status(404).json({ error: "Athlete not found" });
	}

	const note: CoachNoteRow = {
		id: `note-${randomUUID()}`,
		athleteId,
		message,
		createdAt: new Date().toISOString(),
	};

	try {
		db.prepare(
			`
      INSERT INTO coach_notes (id, athleteId, message, createdAt, owner_id)
      VALUES (?, ?, ?, ?, ?)
    `,
		).run(note.id, note.athleteId, note.message, note.createdAt, req.coachId!);

		return res.status(201).json(note);
	} catch (error) {
		console.error("Failed to save coach note:", error);
		return res.status(500).json({ error: "Failed to save coach note" });
	}
});

/* =========================
   HEALTH
========================= */

// ---------------- CAREER PASSPORT (coach professional identity) ----------------
const passportRecordTypes = new Set(["qualification","certification","achievement","experience","endorsement","contribution","other"]);
const passportShareScopes = new Set(["profile","records"]);
function validDateOrNull(value: unknown): string | null { return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null; }
app.get("/api/passport", requireCoachAuth, (req, res) => {
  const coachId = req.coachId!;
  const profile = db.prepare("SELECT headline, discipline, experience_years AS experienceYears, biography, specialties_json AS specialtiesJson, phone, location, coaching_philosophy AS coachingPhilosophy, updated_at AS updatedAt FROM coach_passport_profiles WHERE coach_id=?").get(coachId) as any;
  const records = db.prepare("SELECT id,record_type AS type,title,issuer,description,issued_on AS issuedOn,evidence_url AS evidenceUrl,verification_status AS verificationStatus,created_at AS createdAt FROM coach_passport_records WHERE coach_id=? ORDER BY created_at DESC").all(coachId);
  const shares = db.prepare("SELECT id,recipient_name AS recipientName,recipient_type AS recipientType,scopes_json AS scopesJson,expires_at AS expiresAt,revoked_at AS revokedAt,created_at AS createdAt FROM coach_passport_shares WHERE coach_id=? ORDER BY created_at DESC").all(coachId).map((x:any)=>({...x,scopes:JSON.parse(x.scopesJson),scopesJson:undefined}));
  res.json({profile: profile ? {...profile,specialties: JSON.parse(profile.specialtiesJson),specialtiesJson:undefined} : {headline:"",discipline:"",experienceYears:0,biography:"",specialties:[],phone:"",location:"",coachingPhilosophy:""},records,shares});
});
app.put("/api/passport", requireCoachAuth, authRateLimit, (req, res) => {
  const b=req.body||{}; const headline=String(b.headline||"").trim().slice(0,120); const discipline=String(b.discipline||"").trim().slice(0,60); const biography=String(b.biography||"").trim().slice(0,2000); const phone=String(b.phone||"").trim().slice(0,30); const location=String(b.location||"").trim().slice(0,120); const coachingPhilosophy=String(b.coachingPhilosophy||"").trim().slice(0,1200); const years=Number(b.experienceYears||0); const specialties=Array.isArray(b.specialties)?b.specialties.filter((x:any)=>typeof x==="string").map((x:string)=>x.trim().slice(0,60)).filter(Boolean).slice(0,12):[];
  if(!Number.isInteger(years)||years<0||years>60) return res.status(400).json({error:"Experience must be between 0 and 60 years."});
  db.prepare(`INSERT INTO coach_passport_profiles(coach_id,headline,discipline,experience_years,biography,specialties_json,phone,location,coaching_philosophy,updated_at) VALUES(?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(coach_id) DO UPDATE SET headline=excluded.headline,discipline=excluded.discipline,experience_years=excluded.experience_years,biography=excluded.biography,specialties_json=excluded.specialties_json,phone=excluded.phone,location=excluded.location,coaching_philosophy=excluded.coaching_philosophy,updated_at=CURRENT_TIMESTAMP`).run(req.coachId,headline,discipline,years,biography,JSON.stringify(specialties),phone,location,coachingPhilosophy);
  res.json({success:true});
});
app.post("/api/passport/records", requireCoachAuth, authRateLimit, (req, res) => {
  const b=req.body||{}; const type=String(b.type||""); const title=String(b.title||"").trim(); const issuer=String(b.issuer||"").trim().slice(0,160); const description=String(b.description||"").trim().slice(0,1200); const issuedOn=validDateOrNull(b.issuedOn); const evidenceUrl=String(b.evidenceUrl||"").trim();
  if(!passportRecordTypes.has(type)||title.length<2||title.length>160) return res.status(400).json({error:"Choose a record type and provide a title (2–160 characters)."});
  if(evidenceUrl && (!/^https:\/\//i.test(evidenceUrl)||evidenceUrl.length>1000)) return res.status(400).json({error:"Evidence links must be valid HTTPS URLs."});
  const id=randomUUID(); db.prepare("INSERT INTO coach_passport_records(id,coach_id,record_type,title,issuer,description,issued_on,evidence_url) VALUES(?,?,?,?,?,?,?,?)").run(id,req.coachId,type,title,issuer,description,issuedOn,evidenceUrl);
  res.status(201).json({id,verificationStatus:"self_reported"});
});
app.delete("/api/passport/records/:id", requireCoachAuth, authRateLimit, (req,res)=>{const result=db.prepare("DELETE FROM coach_passport_records WHERE id=? AND coach_id=?").run(req.params.id,req.coachId); if(!result.changes)return res.status(404).json({error:"Passport record not found."});res.json({success:true});});

// Areté review endpoint: only a server-side review secret can mark coach evidence verified.
app.post("/api/admin/coach-records/:id/verify", authRateLimit, (req, res) => {
  const expected = process.env.ARETE_REVIEW_SECRET || "";
  const supplied = String(req.headers["x-arete-review-key"] || "");
  const a = Buffer.from(expected); const b = Buffer.from(supplied);
  if (!expected || a.length !== b.length || !timingSafeEqual(a, b)) return res.status(401).json({ error: "Areté review authorization required." });
  const result = db.prepare("UPDATE coach_passport_records SET verification_status='source_verified' WHERE id=?").run(req.params.id);
  if (!result.changes) return res.status(404).json({ error: "Coach professional record not found." });
  res.json({ success: true, verificationStatus: "source_verified" });
});
app.post("/api/passport/shares", requireCoachAuth, authRateLimit, (req,res)=>{
  const b=req.body||{}; const recipientName=String(b.recipientName||"").trim().slice(0,120); const recipientType=String(b.recipientType||""); const scopes=Array.isArray(b.scopes)?[...new Set(b.scopes.filter((x:any)=>passportShareScopes.has(x)))]:[]; const days=Number(b.validDays||30);
  if(recipientName.length<2||!['arete','institute','partner','other'].includes(recipientType)||!scopes.length||!Number.isInteger(days)||days<1||days>90)return res.status(400).json({error:"Provide a recipient, valid recipient type, at least one data scope and expiry between 1 and 90 days."});
  const id=randomUUID(); const token=randomBytes(32).toString("base64url"); const hash=createHash("sha256").update(token).digest("hex"); const expiresAt=new Date(Date.now()+days*86400000).toISOString();
  db.prepare("INSERT INTO coach_passport_shares(id,coach_id,recipient_name,recipient_type,token_hash,scopes_json,expires_at) VALUES(?,?,?,?,?,?,?)").run(id,req.coachId,recipientName,recipientType,hash,JSON.stringify(scopes),expiresAt);
  res.status(201).json({id,shareToken:token,expiresAt,warning:"Copy this token now. It will not be shown again."});
});
app.delete("/api/passport/shares/:id", requireCoachAuth, authRateLimit, (req,res)=>{const result=db.prepare("UPDATE coach_passport_shares SET revoked_at=CURRENT_TIMESTAMP WHERE id=? AND coach_id=? AND revoked_at IS NULL").run(req.params.id,req.coachId);if(!result.changes)return res.status(404).json({error:"Active share not found."});res.json({success:true});});
app.get("/api/passport/shared/:token", authRateLimit, (req,res)=>{
  const hash=createHash("sha256").update(String(req.params.token||"")).digest("hex"); const share=db.prepare("SELECT * FROM coach_passport_shares WHERE token_hash=? AND revoked_at IS NULL AND datetime(expires_at)>CURRENT_TIMESTAMP").get(hash) as any;
  if(!share)return res.status(404).json({error:"This Career Passport share is invalid, expired or revoked."});
  const scopes=JSON.parse(share.scopes_json); const coach=db.prepare("SELECT id,name,email FROM coaches WHERE id=? AND status='active'").get(share.coach_id) as any; if(!coach)return res.status(404).json({error:"Passport owner unavailable."});
  db.prepare("INSERT INTO coach_passport_share_access(id,share_id,requester) VALUES(?,?,?)").run(randomUUID(),share.id,String(req.headers["x-share-client"]||"").slice(0,120));
  const out:any={owner:{name:coach.name},expiresAt:share.expires_at};
  if(scopes.includes("profile")){const p=db.prepare("SELECT headline,discipline,experience_years AS experienceYears,biography,specialties_json AS specialtiesJson FROM coach_passport_profiles WHERE coach_id=?").get(share.coach_id) as any;out.profile=p?{...p,specialties:JSON.parse(p.specialtiesJson),specialtiesJson:undefined}:null;}
  if(scopes.includes("records"))out.records=db.prepare("SELECT record_type AS type,title,issuer,description,issued_on AS issuedOn,verification_status AS verificationStatus FROM coach_passport_records WHERE coach_id=? ORDER BY created_at DESC").all(share.coach_id);
  res.setHeader("Cache-Control","no-store");res.json(out);
});

app.get("/api/health", (_req, res) => {
  try {
    db.prepare("SELECT 1").get();
    res.json({ status: "ok", service: "kyron-coach-server", database: "ok" });
  } catch {
    res.status(503).json({ status: "error", service: "kyron-coach-server", database: "unavailable" });
  }
});

/* =========================
   ATHLETES: READ
========================= */

// Read all athletes, including persisted performance stats.
app.get("/api/athletes", (req, res) => {
	try {
		const athletes = db
			.prepare(
				`
        SELECT
          id,
          name,
          age,
          weightClass,
          category,
          status,
          power,
          speed,
          endurance,
          createdAt,
          updatedAt
        FROM athletes
        WHERE owner_id = ?
        ORDER BY name COLLATE NOCASE
      `,
			)
			.all(req.coachId!);

		res.json(athletes);
	} catch (error) {
		console.error("Failed to read athletes:", error);
		res.status(500).json({ error: "Failed to load athletes" });
	}
});

// Read one athlete.
app.get("/api/athletes/:id", (req, res) => {
	try {
		const athlete = getAthlete(req.params.id, req.coachId!);

		if (!athlete) {
			return res.status(404).json({ error: "Athlete not found" });
		}

		return res.json(athlete);
	} catch (error) {
		console.error("Failed to read athlete:", error);
		return res.status(500).json({ error: "Failed to load athlete" });
	}
});

/* =========================
   ATHLETES: CREATE
========================= */

app.post("/api/athletes", (req, res) => {
	if (!isValidAthleteInput(req.body)) {
		return res.status(400).json({
			error:
				"Invalid athlete. Provide name, positive integer age, weightClass, category, and power, speed, and endurance scores from 0 to 10.",
		});
	}

	const input = req.body;
	const id = `athlete-${randomUUID()}`;

	try {
		db.prepare(
			`
      INSERT INTO athletes (
        id,
        name,
        age,
        weightClass,
        category,
        status,
        power,
        speed,
        endurance,
        createdAt,
        updatedAt, owner_id
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'), ?)
    `,
		).run(
			id,
			input.name.trim(),
			input.age,
			input.weightClass.trim(),
			input.category.trim(),
			input.status ?? "Active",
			input.power,
			input.speed,
			input.endurance,
            req.coachId!,
		);

		const athlete = getAthlete(id, req.coachId!);

		return res.status(201).json(athlete);
	} catch (error) {
		console.error("Failed to create athlete:", error);
		return res.status(500).json({ error: "Failed to save athlete" });
	}
});

/* =========================
   ATHLETES: UPDATE
========================= */

// Supports updating performance stats and other athlete details.
app.patch("/api/athletes/:id", (req, res) => {
	const existing = getAthlete(req.params.id, req.coachId!);

	if (!existing) {
		return res.status(404).json({ error: "Athlete not found" });
	}

	const allowedFields = [
		"name",
		"age",
		"weightClass",
		"category",
		"status",
		"power",
		"speed",
		"endurance",
	] as const;

	const body = req.body && typeof req.body === "object" && !Array.isArray(req.body)
    ? req.body as Record<string, unknown>
    : {};
  if (Object.keys(body).length === 0) {
    return res.status(400).json({ error: "Provide at least one athlete field to update." });
  }

	const unknownFields = Object.keys(body).filter(
		(key) => !allowedFields.includes(key as (typeof allowedFields)[number]),
	);

	if (unknownFields.length > 0) {
		return res.status(400).json({
			error: `Unsupported fields: ${unknownFields.join(", ")}`,
		});
	}

	const updated = {
		name: body.name ?? existing.name,
		age: body.age ?? existing.age,
		weightClass: body.weightClass ?? existing.weightClass,
		category: body.category ?? existing.category,
		status: body.status ?? existing.status,
		power: body.power ?? existing.power,
		speed: body.speed ?? existing.speed,
		endurance: body.endurance ?? existing.endurance,
	};

	if (!isValidAthleteInput(updated)) {
		return res.status(400).json({
			error: "Invalid athlete data or performance score. Scores must be 0–10.",
		});
	}

	try {
		db.prepare(
			`
      UPDATE athletes
      SET
        name = ?,
        age = ?,
        weightClass = ?,
        category = ?,
        status = ?,
        power = ?,
        speed = ?,
        endurance = ?,
        updatedAt = datetime('now')
      WHERE id = ? AND owner_id = ?
    `,
		).run(
			updated.name.trim(),
			updated.age,
			updated.weightClass.trim(),
			updated.category.trim(),
			updated.status ?? "Active",
			updated.power,
			updated.speed,
			updated.endurance,
			req.params.id,
            req.coachId!,
		);

		return res.json(getAthlete(req.params.id, req.coachId!));
	} catch (error) {
		console.error("Failed to update athlete:", error);
		return res.status(500).json({ error: "Failed to update athlete" });
	}
});

/* =========================
   ATHLETES: DELETE
========================= */

app.delete("/api/athletes/:id", (req, res) => {
	try {
		const result = db
			.prepare("DELETE FROM athletes WHERE id = ? AND owner_id = ?")
			.run(req.params.id, req.coachId!);

		if (result.changes === 0) {
			return res.status(404).json({ error: "Athlete not found" });
		}

		return res.status(204).end();
	} catch (error) {
		console.error("Failed to delete athlete:", error);
		return res.status(500).json({ error: "Failed to delete athlete" });
	}
});

/* =========================
   COMPETITIONS
========================= */

app.get("/api/competitions", (_req, res) => {
	try {
		res.json(getCompetitions());
	} catch (error) {
		console.error("Failed to load competitions:", error);
		res.status(500).json({ error: "Failed to load competitions" });
	}
});

/* =========================
   INGESTION
========================= */

app.post("/api/internal/ingestion/run", async (req, res) => {
  const expected = process.env.INGESTION_SECRET || "";
  const supplied = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!expected || supplied.length !== expected.length ||
      !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
    return res.status(401).json({ error: "Invalid ingestion credentials." });
  }
	try {
		const discovered = await runIngestion();

		res.json({
			success: true,
			discovered,
		});
	} catch (error) {
		console.error("Ingestion failed:", error);

		res.status(500).json({
			success: false,
			error: "Ingestion failed",
		});
	}
});

/* =========================
   ERROR HANDLING
========================= */
app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (error instanceof Error && error.message.includes("Origin is not allowed by CORS")) {
    return res.status(403).json({ error: "This frontend origin is not permitted." });
  }
  if (error && typeof error === "object" && "type" in error && error.type === "entity.parse.failed") {
    return res.status(400).json({ error: "The request body contains invalid JSON." });
  }
  if (error && typeof error === "object" && "type" in error && error.type === "entity.too.large") {
    return res.status(413).json({ error: "The request body exceeds the 1 MB limit." });
  }
  console.error("Unhandled request error:", error);
  return res.status(500).json({ error: "An unexpected server error occurred." });
});

/* =========================
   START SERVER
========================= */

let ingestionTimer: NodeJS.Timeout | undefined;
const server = app.listen(PORT, () => {
  console.log(`🥊 Kyron Coach server running at http://localhost:${PORT}`);
  console.log("Kyron database initialized using configured DATA_DIR.");

  // Competition ingestion is opt-in. The protected manual endpoint remains available;
  // enabling a scheduler is an explicit deployment decision rather than hidden startup work.
  if (process.env.ENABLE_SCHEDULED_INGESTION === "true") {
    const configuredInterval = Number(process.env.INGESTION_INTERVAL_MINUTES || 30);
    const intervalMinutes = Number.isFinite(configuredInterval) ? Math.max(15, configuredInterval) : 30;
    const intervalMs = intervalMinutes * 60 * 1000;
    console.log(`Scheduled competition ingestion enabled (every ${intervalMinutes} minutes).`);
    ingestionTimer = setInterval(() => {
      runIngestion().catch((error) => console.error("Scheduled ingestion failed:", error));
    }, intervalMs);
  }
});

function shutdown(signal: string) {
  console.log(`Received ${signal}; closing Kyron cleanly.`);
  if (ingestionTimer) clearInterval(ingestionTimer);
  server.close(() => {
    closeDatabase();
    process.exit(0);
  });
  const forceExit = setTimeout(() => {
    closeDatabase();
    process.exit(1);
  }, 10000);
  forceExit.unref();
}
process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));
