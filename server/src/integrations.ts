import "dotenv/config";
import { Router, type Request, type Response } from "express";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { db } from "./database";
import { requireCoachAuth } from "./auth";

const router = Router();
db.exec(`CREATE TABLE IF NOT EXISTS akiles_athlete_passports (
 athlete_id TEXT PRIMARY KEY,
 athlete_email TEXT NOT NULL,
 passport_json TEXT NOT NULL,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);`);
const integrationKey = process.env.AKILES_INTEGRATION_KEY || "";
const resendApiKey = process.env.RESEND_API_KEY || "";
const emailFrom = process.env.EMAIL_FROM || "";
const akilesAppUrl = (process.env.AKILES_APP_URL || "https://akiles-athlete.vercel.app").replace(/\/$/, "");

async function sendAthleteInvitationEmail(input: { to: string; athleteName: string; coachName: string; message: string }) {
  if (!resendApiKey || !emailFrom) {
    throw new Error("Invitation email is not configured. Set RESEND_API_KEY and EMAIL_FROM on the Kyron backend.");
  }
  const safe = (value: string) => value.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
  const note = input.message ? `<p>${safe(input.message)}</p>` : "";
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${resendApiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: emailFrom,
      to: [input.to],
      subject: `${input.coachName} invited you to connect on Akiles`,
      html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#222"><h2>You're invited to connect with your coach</h2><p>Hello ${safe(input.athleteName)},</p><p>${safe(input.coachName)} has invited you to connect through Kyron Coach and Akiles Athlete.</p>${note}<p>Sign in to Akiles with this email address and open <b>Onboarding</b> to accept the invitation.</p><p><a href="${akilesAppUrl}">Open Akiles Athlete</a></p><p>If you weren't expecting this invitation, you can ignore this email.</p></div>`,
    }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Invitation email could not be delivered (${response.status}): ${detail.slice(0, 300)}`);
  }
}


async function sendCoachAcceptanceEmail(input: {to:string;coachName:string;athleteName:string;athleteEmail:string}) {
  if (!resendApiKey || !emailFrom || !input.to) return;
  const response=await fetch("https://api.resend.com/emails",{
    method:"POST",headers:{Authorization:`Bearer ${resendApiKey}`,"Content-Type":"application/json"},
    body:JSON.stringify({from:emailFrom,to:[input.to],subject:`${input.athleteName} accepted your Akiles invitation`,
      html:`<div style="font-family:Arial,sans-serif;line-height:1.6;color:#222"><h2>Invitation accepted</h2><p>Hello ${input.coachName},</p><p><b>${input.athleteName}</b> (${input.athleteEmail}) accepted your coaching invitation.</p><p>The athlete has now been added to your Kyron roster. Their shared Akiles career and training information is available through the active relationship.</p></div>`})
  });
  if(!response.ok) throw new Error(`Coach acceptance email failed (${response.status}).`);
}


function requireIntegrationKey(req: Request, res: Response, next: () => void) {
	const supplied = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");

	if (!integrationKey || supplied.length !== integrationKey.length) {
		return res.status(401).json({ error: "Invalid integration credentials." });
	}

	const valid = timingSafeEqual(
		Buffer.from(supplied),
		Buffer.from(integrationKey),
	);

	if (!valid) {
		return res.status(401).json({ error: "Invalid integration credentials." });
	}

	next();
}

// ------------------------------------------------------
// COACH PROFILE
// ------------------------------------------------------

router.get("/coaches", requireIntegrationKey, (_req, res) => {
  const coaches = db.prepare(`
    SELECT c.id, c.name, c.email,
      COALESCE(NULLIF(p.discipline,''),'Combat Sports') AS discipline,
      COALESCE(p.location,'') AS location,
      COALESCE(p.experience_years,0) AS experience,
      COALESCE(p.biography,'') AS bio,
      COALESCE(p.specialties_json,'[]') AS specialtiesJson,
      COALESCE(p.headline,'') AS headline, COALESCE(p.phone,'') AS phone,
      CASE WHEN EXISTS (
        SELECT 1 FROM coach_passport_records r WHERE r.coach_id=c.id
        AND r.verification_status IN ('source_verified','institute_verified')
      ) THEN 1 ELSE 0 END AS verified
    FROM coaches c
    LEFT JOIN coach_passport_profiles p ON p.coach_id=c.id
    WHERE c.status='active'
    ORDER BY c.name COLLATE NOCASE
  `).all() as any[];
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.json({ coaches: coaches.map(c => ({
    id:c.id, name:c.name, email:c.email, discipline:c.discipline, location:c.location,
    experience:c.experience, bio:c.bio, headline:c.headline,
    specialties: (()=>{try{return (JSON.parse(c.specialtiesJson)||[]).join(', ')}catch{return ''}})(),
    phone:c.phone, verified:Boolean(c.verified), source:"kyron"
  })) });
});

// ------------------------------------------------------
// ONBOARDING INVITATIONS
// ------------------------------------------------------

router.post("/onboarding-invitations", requireCoachAuth, async (req, res) => {
  const { athleteName, athleteEmail, age, weightClass, category, power, speed, endurance, message } = req.body || {};
  const coachId=req.coachId!;
  const coach=db.prepare("SELECT name,email FROM coaches WHERE id=? AND status='active'").get(coachId) as {name:string;email:string}|undefined;
  const email=typeof athleteEmail === "string" ? athleteEmail.trim().toLowerCase() : "";
  const score=(v:unknown)=>Number.isFinite(Number(v))&&Number(v)>=0&&Number(v)<=10?Number(v):5;
  if(!coach || typeof athleteName!=="string" || athleteName.trim().length<2 || !/^\S+@\S+\.\S+$/.test(email) || !Number.isInteger(Number(age)) || Number(age)<1) {
    return res.status(400).json({error:"Provide athlete name, valid email and age."});
  }
  const existing=db.prepare(`SELECT id,coach_id AS coachId,status FROM akiles_onboarding_invitations WHERE lower(athlete_email)=? AND status='pending' ORDER BY created_at DESC LIMIT 1`).get(email) as any;
  const activeRelationship=db.prepare("SELECT id FROM akiles_relationships WHERE lower(athlete_email)=? AND status='active' LIMIT 1").get(email);
  if(activeRelationship) return res.status(409).json({error:"This athlete already has an active Kyron relationship."});
  if(existing?.status==='pending' && existing.coachId!==coachId) return res.status(409).json({error:"This athlete already has a pending invitation from another coach."});
  const id=existing?.id||randomUUID();
  const note=String(message||'').slice(0,1000);
  if(existing) {
    db.prepare(`UPDATE akiles_onboarding_invitations SET athlete_id=NULL,athlete_name=?,athlete_age=?,athlete_weight_class=?,athlete_category=?,initial_power=?,initial_speed=?,initial_endurance=?,coach_name=?,message=? WHERE id=? AND coach_id=? AND status='pending'`)
      .run(athleteName.trim(),Number(age),String(weightClass||'60 kg').slice(0,40),String(category||'Elite').slice(0,40),score(power),score(speed),score(endurance),coach.name,note,id,coachId);
  } else {
    db.prepare(`INSERT INTO akiles_onboarding_invitations (id,athlete_id,athlete_name,athlete_email,athlete_age,athlete_weight_class,athlete_category,initial_power,initial_speed,initial_endurance,coach_id,coach_name,message,status) VALUES (?,NULL,?,?,?,?,?,?,?,?,?,?,?,'pending')`)
      .run(id,athleteName.trim(),email,Number(age),String(weightClass||'60 kg').slice(0,40),String(category||'Elite').slice(0,40),score(power),score(speed),score(endurance),coachId,coach.name,note);
  }
  try { await sendAthleteInvitationEmail({to:email,athleteName:athleteName.trim(),coachName:coach.name,message:note}); }
  catch(error) { return res.status(502).json({error:error instanceof Error?error.message:"Could not send invitation email."}); }
  res.status(201).json({invitation:{id,athleteName:athleteName.trim(),athleteEmail:email,coachId,coachName:coach.name,status:'pending'},message:'Invitation sent. The athlete will appear in your roster after accepting.'});
});

// Coach-facing invitation inbox: pending and accepted states are visible to the sender.
router.get("/coach-invitations", requireCoachAuth, (req,res)=>{
  const invitations=db.prepare(`SELECT id,athlete_id AS athleteId,athlete_name AS athleteName,athlete_email AS athleteEmail,status,created_at AS createdAt,responded_at AS respondedAt FROM akiles_onboarding_invitations WHERE coach_id=? ORDER BY created_at DESC LIMIT 100`).all(req.coachId!);
  res.setHeader("Cache-Control","no-store, max-age=0");
  res.json({invitations});
});

router.get("/onboarding-invitations", requireIntegrationKey, (req, res) => {
	const email = String(req.query.email || "")
		.trim()
		.toLowerCase();

	if (!email) {
		return res.status(400).json({ error: "Athlete email is required." });
	}

	const invitations = db
		.prepare(
			`SELECT
        id,
        athlete_id AS athleteId,
        athlete_name AS athleteName,
        athlete_email AS athleteEmail,
        coach_id AS coachId,
        coach_name AS coachName,
        message,
        status,
        created_at AS createdAt,
        responded_at AS respondedAt
       FROM akiles_onboarding_invitations
       WHERE lower(athlete_email) = ?
       ORDER BY created_at DESC`,
		)
		.all(email);

	res.json({ invitations });
});

router.post(
	"/onboarding-invitations/:id/respond",
	requireIntegrationKey,
	async (req, res) => {
		const { athleteEmail, decision } = req.body || {};

		if (
			typeof athleteEmail !== "string" ||
			!["accepted", "declined"].includes(decision)
		) {
			return res.status(400).json({
				error: "Athlete email and accepted/declined decision are required.",
			});
		}

		const email = athleteEmail.trim().toLowerCase();

		const invitation = db
			.prepare(
				`SELECT * FROM akiles_onboarding_invitations
         WHERE id = ? AND lower(athlete_email) = ?`,
			)
			.get(req.params.id, email) as any;

		if (!invitation) {
			return res.status(404).json({
				error: "Invitation not found for this athlete.",
			});
		}

		if (invitation.status !== "pending") {
			return res.status(409).json({
				error: "This invitation has already been answered.",
			});
		}


		if (decision === "accepted") {
			const active = db
				.prepare(
					`SELECT id FROM akiles_relationships
           WHERE lower(athlete_email) = ? AND status = 'active'`,
				)
				.get(email);

			if (active) {
				return res.status(409).json({
					error:
						"An active coach relationship already exists for this athlete.",
				});
			}
		}

		const relationshipId = decision === "accepted" ? randomUUID() : null;
    let createdAthleteId: string | null = null;

		const tx = db.transaction(() => {
			db.prepare(
				`UPDATE akiles_onboarding_invitations
         SET status = ?, responded_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
			).run(decision, req.params.id);

			if (decision === "accepted") {
        createdAthleteId = invitation.athlete_id || `athlete-${randomUUID()}`;
        if (!invitation.athlete_id) {
          db.prepare(`INSERT INTO athletes (id,name,age,weightClass,category,status,power,speed,endurance,createdAt,updatedAt,owner_id)
            VALUES (?,?,?,?,?,'Active',?,?,?,datetime('now'),datetime('now'),?)`).run(
            createdAthleteId, invitation.athlete_name, Number(invitation.athlete_age || 18),
            invitation.athlete_weight_class || '60 kg', invitation.athlete_category || 'Elite',
            Number(invitation.initial_power ?? 5), Number(invitation.initial_speed ?? 5), Number(invitation.initial_endurance ?? 5), invitation.coach_id
          );
          db.prepare("UPDATE akiles_onboarding_invitations SET athlete_id=? WHERE id=?").run(createdAthleteId, req.params.id);
        }
				db.prepare(
					`UPDATE akiles_onboarding_invitations
           SET status = 'superseded'
           WHERE lower(athlete_email) = ?
             AND id <> ?
             AND status = 'pending'`,
				).run(email, req.params.id);

				db.prepare(
					`INSERT INTO akiles_relationships
            (id, invitation_id, athlete_id, athlete_email, athlete_name,
             coach_id, coach_name, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'active')`,
				).run(
					relationshipId,
					invitation.id,
					createdAthleteId,
					invitation.athlete_email,
					invitation.athlete_name,
					invitation.coach_id,
					invitation.coach_name,
				);
			}
		});

		tx();
    if (decision === "accepted") {
      try {
        const coach = db.prepare("SELECT name,email FROM coaches WHERE id=?").get(invitation.coach_id) as {name:string;email:string}|undefined;
        if (coach?.email) await sendCoachAcceptanceEmail({to:coach.email,coachName:coach.name,athleteName:invitation.athlete_name,athleteEmail:email});
      } catch (error) { console.error("Coach acceptance notification email failed:", error); }
    }

		res.json({
			success: true,
			decision,
			relationshipId,
			athleteId: createdAthleteId,
		});
	},
);

// Athlete-initiated unassignment revokes the active relationship immediately.
router.delete("/relationship", requireIntegrationKey, (req,res)=>{
  const email=String(req.query.email||'').trim().toLowerCase();
  if(!email) return res.status(400).json({error:"Athlete email is required."});
  const result=db.prepare(`UPDATE akiles_relationships SET status='inactive' WHERE lower(athlete_email)=? AND status='active'`).run(email);
  res.json({success:true,unassigned:result.changes>0});
});

// ------------------------------------------------------
// ACTIVE RELATIONSHIP
// ------------------------------------------------------

router.get("/relationship", requireIntegrationKey, (req, res) => {
	const email = String(req.query.email || "")
		.trim()
		.toLowerCase();

	if (!email) {
		return res.status(400).json({ error: "Athlete email is required." });
	}

	const relationship = db
		.prepare(
			`SELECT
        id AS relationshipId,
        athlete_id AS athleteId,
        athlete_email AS athleteEmail,
        athlete_name AS athleteName,
        coach_id AS coachId,
        coach_name AS coachName,
        status,
        created_at AS createdAt
       FROM akiles_relationships
       WHERE lower(athlete_email) = ?
         AND status = 'active'
       ORDER BY created_at DESC
       LIMIT 1`,
		)
		.get(email);

	res.json({ relationship: relationship || null });
});

// Akiles pushes the athlete-owned Passport snapshot after an active relationship exists.
router.post("/athlete-passports", requireIntegrationKey, (req, res) => {
 const email=String(req.body?.athleteEmail||"").trim().toLowerCase();
 const athleteId=String(req.body?.athleteId||"").trim();
 const passport=req.body?.passport;
 if(!email||!athleteId||!passport||typeof passport!=="object")return res.status(400).json({error:"Athlete identity and Passport snapshot are required."});
 const active=db.prepare(`SELECT id FROM akiles_relationships WHERE athlete_id=? AND lower(athlete_email)=? AND status='active' ORDER BY created_at DESC LIMIT 1`).get(athleteId,email);
 if(!active)return res.status(403).json({error:"An active athlete-coach relationship is required before sharing the Passport."});
 const payload=JSON.stringify(passport);
 if(payload.length>200000)return res.status(413).json({error:"Passport snapshot is too large."});
 db.prepare(`INSERT INTO akiles_athlete_passports(athlete_id,athlete_email,passport_json,updated_at) VALUES(?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(athlete_id) DO UPDATE SET athlete_email=excluded.athlete_email,passport_json=excluded.passport_json,updated_at=CURRENT_TIMESTAMP`).run(athleteId,email,payload);
 res.json({success:true,updatedAt:new Date().toISOString()});
});

// Coach can read the Passport only for an athlete with an active relationship to that coach.
router.get("/athletes/:athleteId/passport", requireCoachAuth, (req, res) => {
 const relationship=db.prepare(`SELECT id FROM akiles_relationships WHERE athlete_id=? AND coach_id=? AND status='active' ORDER BY created_at DESC LIMIT 1`).get(req.params.athleteId,req.coachId!);
 if(!relationship)return res.status(403).json({error:"The athlete's Career Passport is available only while your coaching relationship is active."});
 const row=db.prepare("SELECT passport_json AS passport,updated_at AS updatedAt FROM akiles_athlete_passports WHERE athlete_id=?").get(req.params.athleteId) as any;
 if(!row)return res.json({passport:null,updatedAt:null});
 res.setHeader("Cache-Control","no-store");res.json({passport:JSON.parse(row.passport),updatedAt:row.updatedAt});
});

// ------------------------------------------------------
// AKILES WORKOUTS -> KYRON
// ------------------------------------------------------

router.post("/workout-completions", requireIntegrationKey, (req, res) => {
	const body = req.body || {};
	const workout = body.workout;

	if (
		!body.relationshipId ||
		!body.athleteId ||
		!body.athleteEmail ||
		!workout ||
		!workout.id ||
		!workout.title ||
		!/^\d{4}-\d{2}-\d{2}$/.test(workout.date || "")
	) {
		return res.status(400).json({
			error: "A valid relationship, athlete and workout record are required.",
		});
	}

	const email = String(body.athleteEmail).trim().toLowerCase();

	const relationship = db
		.prepare(
			`SELECT id, athlete_id
       FROM akiles_relationships
       WHERE id = ?
         AND athlete_id = ?
         AND lower(athlete_email) = ?
         AND status = 'active'`,
		)
		.get(body.relationshipId, body.athleteId, email) as
		| { id: string; athlete_id: string }
		| undefined;

	if (!relationship) {
		return res.status(403).json({
			error: "No active Kyron relationship exists for this athlete.",
		});
	}

	const w = workout;

	db.prepare(
		`INSERT OR IGNORE INTO akiles_shared_workouts
      (id, relationship_id, athlete_id, athlete_email, title, category,
       log_date, duration, sets, reps, rounds, rpe, notes, source_workout_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
	).run(
		randomUUID(),
		relationship.id,
		relationship.athlete_id,
		email,
		String(w.title).slice(0, 120),
		String(w.category || "Training").slice(0, 60),
		w.date,
		Number(w.duration || 0),
		w.sets ?? null,
		w.reps ?? null,
		w.rounds ?? null,
		Number(w.rpe || 5),
		String(w.notes || "").slice(0, 2000),
		String(w.id),
	);

	res.status(201).json({ success: true });
});

// Coach-facing workout history for a specific Kyron athlete.
router.get(
	"/athletes/:athleteId/workouts",
	requireCoachAuth,
	(req, res) => {
		const workouts = db
			.prepare(
				`SELECT
          id,
          title,
          category,
          log_date AS date,
          duration,
          sets,
          reps,
          rounds,
          rpe,
          notes,
          source_workout_id AS sourceWorkoutId
         FROM akiles_shared_workouts
         WHERE athlete_id = ? AND relationship_id IN (SELECT id FROM akiles_relationships WHERE coach_id = ?)
         ORDER BY log_date DESC`,
			)
			.all(req.params.athleteId, req.coachId!);

		res.json({ workouts });
	},
);

// ------------------------------------------------------
// KYRON SCHEDULE -> AKILES
// ------------------------------------------------------

router.get("/assigned-workouts", requireIntegrationKey, (req, res) => {
	const email = String(req.query.email || "")
		.trim()
		.toLowerCase();

	if (!email) {
		return res.status(400).json({ error: "Athlete email is required." });
	}

	const relationship = db
		.prepare(
			`SELECT athlete_id, coach_id
       FROM akiles_relationships
       WHERE lower(athlete_email) = ?
         AND status = 'active'
       ORDER BY created_at DESC
       LIMIT 1`,
		)
		.get(email) as { athlete_id: string | null; coach_id: string } | undefined;

	if (!relationship?.athlete_id) {
		return res.json({ workouts: [] });
	}
	const athleteId = relationship.athlete_id;
	const coachId = relationship.coach_id;

	const rows = db
		.prepare(
			`SELECT s.data_json
       FROM training_sessions s
       INNER JOIN session_athletes sa ON sa.session_id = s.id
       WHERE sa.athlete_id = ? AND s.owner_id = ?
       ORDER BY s.session_date, s.session_time`,
		)
		.all(relationship.athlete_id, coachId) as { data_json: string }[];

	const workouts = rows
		.map((row) => {
			try {
				const workout = JSON.parse(row.data_json);

				return {
					...workout,
					athleteRpe: workout.efforts?.[athleteId] ?? workout.rpe ?? null,
				};
			} catch {
				return null;
			}
		})
		.filter(Boolean);

	res.json({ workouts });
});

// ------------------------------------------------------
// COACH NOTES -> AKILES
// ------------------------------------------------------
router.get("/coach-notes", requireIntegrationKey, (req, res) => {
	const email = String(req.query.email || "")
		.trim()
		.toLowerCase();
	if (!email)
		return res.status(400).json({ error: "Athlete email is required." });

	const relationship = db
		.prepare(
			`SELECT athlete_id AS athleteId, coach_name AS coachName, coach_id AS coachId
     FROM akiles_relationships
     WHERE lower(athlete_email) = ? AND status = 'active'
     ORDER BY created_at DESC LIMIT 1`,
		)
		.get(email) as { athleteId: string | null; coachName: string; coachId: string } | undefined;

	if (!relationship?.athleteId) return res.json({ notes: [] });
	const notes = db
		.prepare(
			`SELECT id, athleteId, message, createdAt
     FROM coach_notes WHERE athleteId = ? AND owner_id = ?
     ORDER BY createdAt DESC, rowid DESC`,
		)
		.all(relationship.athleteId, relationship.coachId);
	res.json({ notes, coachName: relationship.coachName });
});

// ------------------------------------------------------
// KYRON COACH COMPLETION
// Kyron remains the source of truth. Akiles pulls completed sessions
// through GET /assigned-workouts using KYRON_API_URL + the shared key.
// ------------------------------------------------------
router.post("/training-sessions/:sessionId/complete", requireCoachAuth, (req, res) => {
	const sessionId = String(req.params.sessionId || "");
	const session = db.prepare(`SELECT id, data_json AS dataJson FROM training_sessions WHERE id = ? AND owner_id = ?`).get(sessionId, req.coachId!) as { id: string; dataJson: string } | undefined;
	if (!session) return res.status(404).json({ error: "Training session not found." });

	let workout: any;
	try { workout = JSON.parse(session.dataJson); }
	catch { return res.status(500).json({ error: "Stored training session is invalid." }); }

	const athleteIds = (db.prepare(`SELECT athlete_id AS athleteId FROM session_athletes WHERE session_id = ?`).all(sessionId) as Array<{ athleteId: string }>).map((row) => row.athleteId);
	const suppliedEfforts = req.body?.efforts;
	if (!suppliedEfforts || typeof suppliedEfforts !== "object" || Array.isArray(suppliedEfforts)) {
		return res.status(400).json({ error: "Individual athlete effort ratings are required." });
	}
	const efforts: Record<string, number> = {};
	for (const athleteId of athleteIds) {
		const value = Number(suppliedEfforts[athleteId]);
		if (!Number.isInteger(value) || value < 1 || value > 10) {
			return res.status(400).json({ error: `Provide an effort rating from 1 to 10 for every assigned athlete.` });
		}
		efforts[athleteId] = value;
	}
	if (!athleteIds.length) return res.status(400).json({ error: "This session has no assigned athletes." });

	const alreadyCompleted = Boolean(workout.completed);
	const completedAt = typeof workout.completedAt === "string" ? workout.completedAt : new Date().toISOString();
	workout.completed = true;
	workout.completedAt = completedAt;
	workout.efforts = { ...(workout.efforts || {}), ...efforts };
	workout.rpe = Number((Object.values(efforts).reduce((sum, value) => sum + value, 0) / athleteIds.length).toFixed(1));

	db.prepare(`UPDATE training_sessions SET completed = 1, data_json = ? WHERE id = ? AND owner_id = ?`).run(JSON.stringify(workout), sessionId, req.coachId!);
	res.json({ success: true, alreadyCompleted, completedAt, efforts, synced: "available-via-kyron-api" });
});

export default router;
