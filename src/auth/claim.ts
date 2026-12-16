import { asc, db, eq, sql } from "@repo/db"
import { member, organization, user } from "@repo/db/schema/auth"
import { slackWorkspace } from "@repo/db/schema/slack"
import { ROLE_MEMBER, ROLE_OWNER } from "@repo/lib/permissions"

export type SlackPerson = {
	teamId: string
	teamName: string
	email: string
	name?: string
	image?: string | null
}

export type JoinResult =
	| { ok: true; orgId: string; userId: string }
	| { ok: false; status: 403 | 409; message: string }

function slugify(value: string): string {
	return (
		value
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-|-$/g, "")
			.slice(0, 48) || "workspace"
	)
}

/** The Slack team this deployment belongs to, once anyone has claimed it. */
export async function deploymentOrg(env: Env) {
	const [org] = await db(env)
		.select()
		.from(organization)
		.orderBy(asc(organization.createdAt))
		.limit(1)
	if (!org) return null
	const [installed] = await db(env)
		.select({ teamId: slackWorkspace.teamId })
		.from(slackWorkspace)
		.where(eq(slackWorkspace.orgId, org.id))
		.limit(1)
	const claimedTeam =
		installed?.teamId ??
		(typeof org.metadata?.slackTeamId === "string"
			? org.metadata.slackTeamId
			: null)
	return { org, teamId: claimedTeam }
}

// A deployment serves one workspace: whoever claims it first owns it, and everyone after must come from that workspace.
export async function joinDeployment(
	env: Env,
	person: SlackPerson,
): Promise<JoinResult> {
	let claimed = await deploymentOrg(env)
	let firstSignIn = false
	if (!claimed) {
		const [created] = await db(env)
			.insert(organization)
			.values({
				name: person.teamName,
				slug: slugify(person.teamName),
				metadata: { slackTeamId: person.teamId, slackTeamName: person.teamName },
			})
			.returning()
		if (!created) {
			return { ok: false, status: 409, message: "Couldn't create the organization." }
		}
		claimed = await deploymentOrg(env)
		firstSignIn = claimed?.org.id === created.id
	}
	if (!claimed) {
		return { ok: false, status: 409, message: "Couldn't create the organization." }
	}
	if (claimed.teamId && claimed.teamId !== person.teamId) {
		return {
			ok: false,
			status: 403,
			message:
				"This Company Brain belongs to another Slack workspace. Sign in with your account on that workspace.",
		}
	}

	const email = person.email.trim().toLowerCase()
	const [existing] = await db(env)
		.select({ id: user.id })
		.from(user)
		.where(sql`lower(${user.email}) = ${email}`)
		.limit(1)
	let userId = existing?.id
	if (userId) {
		await db(env)
			.update(user)
			.set({
				name: person.name || undefined,
				image: person.image ?? null,
				updatedAt: new Date(),
			})
			.where(eq(user.id, userId))
	} else {
		const [created] = await db(env)
			.insert(user)
			.values({ email, name: person.name ?? email, image: person.image })
			.returning({ id: user.id })
		userId = created?.id
	}
	if (!userId) {
		return { ok: false, status: 409, message: "Couldn't create your account." }
	}

	await db(env)
		.insert(member)
		.values({
			organizationId: claimed.org.id,
			userId,
			role: firstSignIn ? ROLE_OWNER : ROLE_MEMBER,
		})
		.onConflictDoNothing({ target: [member.organizationId, member.userId] })

	return { ok: true, orgId: claimed.org.id, userId }
}
