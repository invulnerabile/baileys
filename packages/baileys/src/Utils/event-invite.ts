import { Boom } from '@hapi/boom'
import { proto } from 'protococktail'
import type { EventInviteOptions } from '../Types'

const { EventStatus } = proto.Message.EventInviteMessage

const toSeconds = (name: string, date: Date) => {
	const seconds = Math.floor(date.getTime() / 1000)
	if (!Number.isFinite(seconds)) {
		throw new Boom(`eventInvite.${name} is not a valid date`, { statusCode: 400 })
	}

	return seconds
}

/** Builds the invitation to an event people can share. WhatsApp Web drops one without its ID or title. */
export const buildEventInviteMessage = (invite: EventInviteOptions): proto.Message.IEventInviteMessage => {
	const title = invite.title?.trim()
	if (!invite.id || !title) {
		throw new Boom('eventInvite needs the id and the title of the event', { statusCode: 400 })
	}

	const startTime = invite.startDate && toSeconds('startDate', invite.startDate)
	const endTime = invite.endDate && toSeconds('endDate', invite.endDate)
	if (startTime !== undefined && endTime !== undefined && endTime < startTime) {
		throw new Boom('eventInvite.endDate cannot be before startDate', { statusCode: 400 })
	}

	const { jpegThumbnail } = invite
	return {
		eventId: invite.id,
		eventTitle: title,
		startTime,
		endTime,
		caption: invite.caption,
		callLink: invite.callLink,
		locationName: invite.locationName,
		isCanceled: invite.isCanceled ?? false,
		status: invite.isCanceled ? undefined : EventStatus.ACTIVE,
		...(jpegThumbnail
			? { jpegThumbnail: typeof jpegThumbnail === 'string' ? Buffer.from(jpegThumbnail, 'base64') : jpegThumbnail }
			: {})
	}
}
