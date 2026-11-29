// utils/caseUtils.js
// Helpers around the Case model: create, lookup, list, hide, status transitions.
// Moderation commands (warn/ban/kick/timeout/etc.) call createCase() so /history and /case work.

const Case = require('../models/Case')

/**
 * Create a new case record with the next per-guild sequential caseNumber.
 * @returns {Promise<Case>}
 */
async function createCase({
    guildId,
    userId,
    moderatorId,
    type,
    reason = null,
    durationMs = null,
}) {
    const expiresAt = durationMs ? new Date(Date.now() + durationMs) : null
    // Two simultaneous actions read the same "last" number; the unique
    // {guildId, caseNumber} index rejects the loser (E11000), so retry with a fresh number.
    for (let attempt = 0; ; attempt++) {
        const last = await Case.findOne({ guildId })
            .sort({ caseNumber: -1 })
            .select('caseNumber')
            .lean()
        try {
            return await Case.create({
                guildId,
                caseNumber: (last?.caseNumber ?? 0) + 1,
                userId,
                moderatorId,
                type,
                reason,
                durationMs,
                expiresAt,
                status: 'active',
                hidden: false,
            })
        } catch (error) {
            if (error?.code !== 11000 || attempt >= 9) throw error
        }
    }
}

const getCaseByNumber = (guildId, caseNumber) =>
    Case.findOne({ guildId, caseNumber }).lean()

const getCaseById = (guildId, id) => Case.findOne({ _id: id, guildId }).lean()

async function listCases({
    guildId,
    userId = null,
    type = null,
    limit = 10,
    offset = 0,
}) {
    const filter = { guildId, hidden: false }
    if (userId) filter.userId = userId
    if (type && type !== 'all') filter.type = type

    const [total, rows] = await Promise.all([
        Case.countDocuments(filter),
        Case.find(filter)
            .sort({ caseNumber: -1 })
            .skip(offset)
            .limit(limit)
            .lean(),
    ])
    return { rows, total }
}

async function countActiveByType(guildId, userId, type) {
    return Case.countDocuments({
        guildId,
        userId,
        type,
        status: 'active',
        hidden: false,
    })
}

function getActiveCases(guildId, userId, type = null) {
    const filter = { guildId, userId, status: 'active', hidden: false }
    if (type) filter.type = type
    return Case.find(filter).sort({ caseNumber: -1 }).lean()
}

const setCaseStatus = (id, status) =>
    Case.findByIdAndUpdate(
        id,
        { status, updatedAt: new Date() },
        { new: true }
    ).lean()

async function setActiveCasesStatus(guildId, userId, type, status) {
    await Case.updateMany(
        { guildId, userId, type, status: 'active', hidden: false },
        { $set: { status, updatedAt: new Date() } }
    )
}

const hideCase = (id) =>
    Case.findByIdAndUpdate(
        id,
        { hidden: true, updatedAt: new Date() },
        { new: true }
    ).lean()

const getActiveTempCases = () =>
    Case.find({
        status: 'active',
        hidden: false,
        expiresAt: { $ne: null, $gt: new Date() },
        type: { $in: ['mute', 'ban'] },
    }).lean()

module.exports = {
    createCase,
    getCaseByNumber,
    getCaseById,
    listCases,
    countActiveByType,
    getActiveCases,
    setCaseStatus,
    setActiveCasesStatus,
    hideCase,
    getActiveTempCases,
}
