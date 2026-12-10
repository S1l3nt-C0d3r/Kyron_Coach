import { useEffect, useState, type FormEvent } from "react";
import { apiFetch, apiUrl } from "../lib/api";

type PassportRecord = {
	id: string;
	type: string;
	title: string;
	issuer: string;
	description: string;
	issuedOn: string | null;
	evidenceUrl: string;
	verificationStatus: string;
	createdAt: string;
};

type PassportShare = {
	id: string;
	recipientName: string;
	recipientType: string;
	scopes: string[];
	expiresAt: string;
	revokedAt: string | null;
};

type PassportData = {
	profile: {
		headline: string;
		discipline: string;
		experienceYears: number;
		biography: string;
		specialties: string[];
	};
	records: PassportRecord[];
	shares: PassportShare[];
};

const empty: PassportData = {
	profile: {
		headline: "",
		discipline: "",
		experienceYears: 0,
		biography: "",
		specialties: [],
	},
	records: [],
	shares: [],
};

export default function CareerPassport() {
	const [data, setData] = useState<PassportData>(empty);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [notice, setNotice] = useState("");
	const [token, setToken] = useState("");

	const [record, setRecord] = useState({
		type: "qualification",
		title: "",
		issuer: "",
		description: "",
		issuedOn: "",
		evidenceUrl: "",
	});

	const [share, setShare] = useState({
		recipientName: "",
		recipientType: "arete",
		profile: true,
		records: true,
		validDays: 30,
	});

	const load = async () => {
		setBusy(true);
		setError("");

		try {
			const r = await apiFetch(apiUrl("/api/passport"));
			const d = await r.json();

			if (!r.ok) {
				throw new Error(d.error || "Could not load Career Passport.");
			}

			setData(d);
		} catch (e) {
			setError(
				e instanceof Error ? e.message : "Could not load Career Passport.",
			);
		} finally {
			setBusy(false);
		}
	};

	useEffect(() => {
		void load();
	}, []);

	const save = async () => {
		setBusy(true);

		try {
			const r = await apiFetch(apiUrl("/api/passport"), {
				method: "PUT",
				headers: {
					"Content-Type": "application/json",
				},
				body: JSON.stringify(data.profile),
			});

			const d = await r.json();

			if (!r.ok) {
				throw new Error(d.error || "Could not save profile.");
			}

			setNotice("Professional profile saved.");
		} catch (e) {
			setError(e instanceof Error ? e.message : "Save failed.");
		} finally {
			setBusy(false);
		}
	};

	const addRecord = async (e: FormEvent) => {
		e.preventDefault();
		setBusy(true);

		try {
			const r = await apiFetch(apiUrl("/api/passport/records"), {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
				},
				body: JSON.stringify(record),
			});

			const d = await r.json();

			if (!r.ok) {
				throw new Error(d.error || "Could not add record.");
			}

			setRecord({
				type: "qualification",
				title: "",
				issuer: "",
				description: "",
				issuedOn: "",
				evidenceUrl: "",
			});

			setNotice("Record added as self-reported.");
			await load();
		} catch (e) {
			setError(e instanceof Error ? e.message : "Could not add record.");
		} finally {
			setBusy(false);
		}
	};

	const createShare = async (e: FormEvent) => {
		e.preventDefault();
		setBusy(true);

		try {
			const scopes = [
				...(share.profile ? ["profile"] : []),
				...(share.records ? ["records"] : []),
			];

			const r = await apiFetch(apiUrl("/api/passport/shares"), {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					recipientName: share.recipientName,
					recipientType: share.recipientType,
					scopes,
					validDays: share.validDays,
				}),
			});

			const d = await r.json();

			if (!r.ok) {
				throw new Error(d.error || "Could not create share.");
			}

			setToken(d.shareToken);
			setShare({
				...share,
				recipientName: "",
			});

			await load();
		} catch (e) {
			setError(e instanceof Error ? e.message : "Could not create consent.");
		} finally {
			setBusy(false);
		}
	};

	const revoke = async (id: string) => {
		const r = await apiFetch(apiUrl(`/api/passport/shares/${id}`), {
			method: "DELETE",
		});

		if (!r.ok) {
			const d = await r.json().catch(() => ({}));
			setError(d.error || "Could not revoke access.");
			return;
		}

		setNotice("Access revoked.");
		await load();
	};

	return (
		<div className="passport-page">
			<header className="page-header">
				<div>
					<p className="eyebrow">KYRON / PROFESSIONAL IDENTITY</p>
					<h1>Career Passport</h1>
					<p className="muted">
						Your coaching credentials, experience and professional
						contributions.
					</p>
				</div>
			</header>

			{error && (
				<div className="empty-state" role="alert">
					{error}
				</div>
			)}

			{notice && <div className="empty-state">{notice}</div>}

			{busy && <p className="muted">Saving…</p>}

			<section className="form-card">
				<h2>Professional profile</h2>

				<div className="form-grid">
					<label>
						Professional headline
						<input
							value={data.profile.headline}
							maxLength={120}
							onChange={(e) =>
								setData({
									...data,
									profile: {
										...data.profile,
										headline: e.target.value,
									},
								})
							}
							placeholder="e.g. Boxing Coach & Athlete Development Specialist"
						/>
					</label>

					<label>
						Primary discipline
						<input
							value={data.profile.discipline}
							maxLength={60}
							onChange={(e) =>
								setData({
									...data,
									profile: {
										...data.profile,
										discipline: e.target.value,
									},
								})
							}
							placeholder="Boxing, MMA…"
						/>
					</label>

					<label>
						Years of experience
						<input
							type="number"
							min="0"
							max="60"
							value={data.profile.experienceYears}
							onChange={(e) =>
								setData({
									...data,
									profile: {
										...data.profile,
										experienceYears: Number(e.target.value),
									},
								})
							}
						/>
					</label>

					<label>
						Specialties
						<input
							value={data.profile.specialties.join(", ")}
							onChange={(e) =>
								setData({
									...data,
									profile: {
										...data.profile,
										specialties: e.target.value
											.split(",")
											.map((x) => x.trim())
											.filter(Boolean)
											.slice(0, 12),
									},
								})
							}
							placeholder="Fundamentals, conditioning…"
						/>
					</label>

					<label className="wide">
						Professional biography
						<textarea
							rows={4}
							maxLength={2000}
							value={data.profile.biography}
							onChange={(e) =>
								setData({
									...data,
									profile: {
										...data.profile,
										biography: e.target.value,
									},
								})
							}
						/>
					</label>
				</div>

				<button className="primary-button" onClick={save} disabled={busy}>
					Save professional profile
				</button>
			</section>

			<section className="form-card">
				<h2>Credentials & contributions</h2>

				<p className="muted">
					New entries are marked self-reported. Verification must be performed
					by an authorised source; you cannot verify your own records.
				</p>

				<form onSubmit={addRecord}>
					<div className="form-grid">
						<label>
							Record type
							<select
								value={record.type}
								onChange={(e) =>
									setRecord({
										...record,
										type: e.target.value,
									})
								}
							>
								{[
									"qualification",
									"certification",
									"achievement",
									"experience",
									"endorsement",
									"contribution",
									"other",
								].map((x) => (
									<option key={x} value={x}>
										{x.replace(/-/g, " ")}
									</option>
								))}
							</select>
						</label>

						<label>
							Title
							<input
								required
								minLength={2}
								maxLength={160}
								value={record.title}
								onChange={(e) =>
									setRecord({
										...record,
										title: e.target.value,
									})
								}
							/>
						</label>

						<label>
							Issuing organisation
							<input
								maxLength={160}
								value={record.issuer}
								onChange={(e) =>
									setRecord({
										...record,
										issuer: e.target.value,
									})
								}
							/>
						</label>

						<label>
							Date
							<input
								type="date"
								value={record.issuedOn}
								onChange={(e) =>
									setRecord({
										...record,
										issuedOn: e.target.value,
									})
								}
							/>
						</label>

						<label className="wide">
							Description
							<textarea
								rows={3}
								maxLength={1200}
								value={record.description}
								onChange={(e) =>
									setRecord({
										...record,
										description: e.target.value,
									})
								}
							/>
						</label>

						<label className="wide">
							Evidence URL (optional, HTTPS only)
							<input
								type="url"
								value={record.evidenceUrl}
								onChange={(e) =>
									setRecord({
										...record,
										evidenceUrl: e.target.value,
									})
								}
								placeholder="https://…"
							/>
						</label>
					</div>

					<button className="primary-button" disabled={busy}>
						Add record
					</button>
				</form>

				<div className="passport-records">
					{data.records.map((x) => (
						<article className="session-card" key={x.id}>
							<div>
								<strong>{x.title}</strong>
								<p>
									{x.type} · {x.issuer || "No issuer listed"}
								</p>
								<small>{x.description}</small>
							</div>

							<span className="status upcoming">
								{x.verificationStatus.replace(/_/g, " ")}
							</span>

							<button
								className="secondary-button"
								onClick={async () => {
									await apiFetch(apiUrl(`/api/passport/records/${x.id}`), {
										method: "DELETE",
									});
									await load();
								}}
							>
								Remove
							</button>
						</article>
					))}

					{!data.records.length && (
						<p className="muted">No professional records added yet.</p>
					)}
				</div>
			</section>

			<section className="form-card">
				<h2>Share with explicit consent</h2>

				<p className="muted">
					Create a time-limited, revocable link for Areté, an institute or a
					partner. The recipient only sees the scopes you select.
				</p>

				<form onSubmit={createShare}>
					<div className="form-grid">
						<label>
							Recipient name
							<input
								required
								minLength={2}
								maxLength={120}
								value={share.recipientName}
								onChange={(e) =>
									setShare({
										...share,
										recipientName: e.target.value,
									})
								}
							/>
						</label>

						<label>
							Recipient type
							<select
								value={share.recipientType}
								onChange={(e) =>
									setShare({
										...share,
										recipientType: e.target.value,
									})
								}
							>
								<option value="arete">Areté</option>
								<option value="institute">Institute</option>
								<option value="partner">Partner</option>
								<option value="other">Other</option>
							</select>
						</label>

						<label>
							Validity (days)
							<input
								type="number"
								min="1"
								max="90"
								value={share.validDays}
								onChange={(e) =>
									setShare({
										...share,
										validDays: Number(e.target.value),
									})
								}
							/>
						</label>

						<div className="wide">
							<label>
								<input
									type="checkbox"
									checked={share.profile}
									onChange={(e) =>
										setShare({
											...share,
											profile: e.target.checked,
										})
									}
								/>
								Share professional profile
							</label>

							<label>
								<input
									type="checkbox"
									checked={share.records}
									onChange={(e) =>
										setShare({
											...share,
											records: e.target.checked,
										})
									}
								/>
								Share credentials and records
							</label>
						</div>
					</div>

					<button className="primary-button" disabled={busy}>
						Create consent link
					</button>
				</form>

				{token && (
					<div className="empty-state">
						<b>Copy this one-time share token now</b>

						<code
							style={{
								display: "block",
								overflowWrap: "anywhere",
								margin: "10px 0",
							}}
						>
							{token}
						</code>

						<button
							className="secondary-button"
							onClick={() => navigator.clipboard?.writeText(token)}
						>
							Copy token
						</button>
					</div>
				)}

				{data.shares.map((x) => (
					<article className="session-card" key={x.id}>
						<div>
							<strong>{x.recipientName}</strong>
							<p>
								{x.recipientType} · {x.scopes.join(", ")} · expires{" "}
								{new Date(x.expiresAt).toLocaleDateString()}
							</p>
						</div>

						{x.revokedAt ? (
							<span className="muted">Revoked</span>
						) : (
							<button className="secondary-button" onClick={() => revoke(x.id)}>
								Revoke access
							</button>
						)}
					</article>
				))}
			</section>

			<div className="privacy-note">
				<b>Privacy by default</b>
				<span>
					Passport entries are private until you create a consent grant. Injury
					history and other medical details are not part of this Passport. Your
					share token can be revoked at any time.
				</span>
			</div>
		</div>
	);
}
