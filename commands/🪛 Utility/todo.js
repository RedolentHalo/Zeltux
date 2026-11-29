const { SlashCommandBuilder, escapeMarkdown } = require('discord.js')
const Todo = require('../../models/Todo')
const { replyAction, replyError, replyInfo } = require('../../utils/embeds')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('todo')
        .setDescription('Manage your todo list.')
        .addSubcommand((subcommand) =>
            subcommand
                .setName('add')
                .setDescription('Add a task to your todo list.')
                .addStringOption((option) =>
                    option
                        .setName('task')
                        .setDescription('The task to add')
                        .setRequired(true)
                        .setMaxLength(200)
                )
                .addStringOption((option) =>
                    option
                        .setName('priority')
                        .setDescription(
                            'Set the priority level: low, medium, high'
                        )
                        .setRequired(false)
                        .addChoices(
                            { name: 'Low', value: 'low' },
                            { name: 'Medium', value: 'medium' },
                            { name: 'High', value: 'high' }
                        )
                )
        )
        .addSubcommand((subcommand) =>
            subcommand.setName('view').setDescription('View your todo list.')
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('delete')
                .setDescription('Delete a task from your todo list.')
                .addIntegerOption((option) =>
                    option
                        .setName('task_number')
                        .setDescription('The task number to delete')
                        .setRequired(true)
                        .setMinValue(1)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('delete_all')
                .setDescription('Delete all tasks from your todo list.')
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('complete')
                .setDescription('Mark a task as completed.')
                .addIntegerOption((option) =>
                    option
                        .setName('task_number')
                        .setDescription('The task number to mark as completed')
                        .setRequired(true)
                        .setMinValue(1)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('priority')
                .setDescription('Change the priority of a task.')
                .addIntegerOption((option) =>
                    option
                        .setName('task_number')
                        .setDescription('The task number to change priority')
                        .setRequired(true)
                        .setMinValue(1)
                )
                .addStringOption((option) =>
                    option
                        .setName('new_priority')
                        .setDescription(
                            'Set the new priority level: low, medium, high'
                        )
                        .setRequired(true)
                        .addChoices(
                            { name: 'Low', value: 'low' },
                            { name: 'Medium', value: 'medium' },
                            { name: 'High', value: 'high' }
                        )
                )
        ),

    async execute(interaction) {
        const subcommand = interaction.options.getSubcommand()
        const userId = interaction.user.id

        if (subcommand === 'add') {
            const task = interaction.options.getString('task').trim()
            const priority =
                interaction.options.getString('priority') || 'medium'
            await Todo.create({ userId, task, priority, dateAdded: new Date() })
            const count = await Todo.countDocuments({ userId })
            return replyAction(interaction, {
                color: 'success',
                title: '📝 Task added',
                description: `${PRIORITY_ICON[priority]} **${clean(task)}**`,
                footerText: `Task #${count} · /todo view to see your list`,
                ephemeral: true,
            })
        }

        if (subcommand === 'view') {
            const todos = await listTodos(userId)
            if (todos.length === 0) {
                return replyInfo(
                    interaction,
                    'Your todo list is empty. Add one with `/todo add`.',
                    { ephemeral: true }
                )
            }
            const done = todos.filter((t) => t.isCompleted).length
            const lines = todos.map((todo, index) => {
                const ts = Math.floor(new Date(todo.dateAdded).getTime() / 1000)
                const text = todo.isCompleted
                    ? `~~${clean(todo.task)}~~`
                    : `**${clean(todo.task)}**`
                return `\`${index + 1}.\` ${todo.isCompleted ? '✅' : (PRIORITY_ICON[todo.priority] ?? '🟡')} ${text} · <t:${ts}:R>`
            })
            return replyAction(interaction, {
                color: 'info',
                title: '📝 Your todo list',
                description: lines.join('\n'),
                footerText: `${done}/${todos.length} completed · 🔴 high 🟡 medium 🟢 low`,
                ephemeral: true,
            })
        }

        if (subcommand === 'delete_all') {
            const { deletedCount } = await Todo.deleteMany({ userId })
            return replyAction(interaction, {
                color: 'warn',
                title: '🗑️ List cleared',
                description:
                    deletedCount > 0
                        ? `Removed **${deletedCount}** task(s).`
                        : 'Your todo list was already empty.',
                ephemeral: true,
            })
        }

        // delete / complete / priority: resolve the number exactly as /todo view numbers it.
        const number = interaction.options.getInteger('task_number')
        const todos = await listTodos(userId)
        const todo = todos[number - 1]
        if (!todo) {
            return replyError(
                interaction,
                todos.length
                    ? `There is no task **#${number}** — you have ${todos.length}. Check \`/todo view\`.`
                    : 'Your todo list is empty.',
                { ephemeral: true }
            )
        }
        const filter = { _id: todo._id, userId } // userId: never touch another user's task

        if (subcommand === 'delete') {
            await Todo.deleteOne(filter)
            return replyAction(interaction, {
                color: 'warn',
                title: '🗑️ Task deleted',
                description: `~~${clean(todo.task)}~~`,
                ephemeral: true,
            })
        }

        if (subcommand === 'complete') {
            await Todo.updateOne(filter, { isCompleted: true })
            return replyAction(interaction, {
                color: 'success',
                title: '✅ Task completed',
                description: `**${clean(todo.task)}**`,
                ephemeral: true,
            })
        }

        if (subcommand === 'priority') {
            const newPriority = interaction.options.getString('new_priority')
            await Todo.updateOne(filter, { priority: newPriority })
            return replyAction(interaction, {
                color: 'info',
                title: '🔄 Priority changed',
                description: `**${clean(todo.task)}**`,
                fields: [
                    { name: 'Task', value: `\`#${number}\``, inline: true },
                    {
                        name: 'Priority',
                        value: `${PRIORITY_ICON[todo.priority] ?? ''} ${todo.priority} → ${PRIORITY_ICON[newPriority]} **${newPriority}**`,
                        inline: true,
                    },
                ],
                ephemeral: true,
            })
        }
    },
}

const PRIORITY_ICON = { high: '🔴', medium: '🟡', low: '🟢' }

// Tasks are user text: escape markdown so a task can't break the layout.
const clean = (s) => escapeMarkdown(String(s ?? ''))

// Stable order shared by view and every edit, so "#3" always means the same task.
const listTodos = (userId) =>
    Todo.find({ userId }).sort({ dateAdded: 1, _id: 1 }).lean()
