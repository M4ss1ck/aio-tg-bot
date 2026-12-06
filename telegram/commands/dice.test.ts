import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Bot, type MiddlewareFn } from 'grammy'
import dice, { DICE_START_PAYLOAD } from './dice'
import { logger } from '../../utils/logger'
import start from '../middleware/start'
import { DICE_WIDGET_HTML } from '../dice/widget.generated'
import enMessages from '../../locales/en.json'
import esMessages from '../../locales/es.json'
import type { MyContext } from '../types'

const BOT_USERNAME = 'dicebot'

interface Call {
    method: string
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    payload: any
}

function translate(key: string): string {
    return (enMessages as Record<string, string>)[key] ?? key
}

const fakeT: MiddlewareFn<MyContext> = async (ctx, next) => {
    ctx.t = translate as unknown as MyContext['t']
    await next()
}

const WIDGET_NOT_ALLOWED = 'Bad Request: INPUT_MEDIA_WIDGET_NOT_ALLOWED'

function setup(options: { widgetError?: boolean } = {}) {
    const calls: Call[] = []
    const bot = new Bot<MyContext>('123456:dice-test-token', {
        botInfo: { id: 999, is_bot: true, first_name: 'Dice', username: BOT_USERNAME } as Bot<MyContext>['botInfo'],
    })
    bot.api.config.use(async (_prev, method, payload) => {
        calls.push({ method, payload })
        if (method === 'sendWidget' && options.widgetError) {
            return { ok: false, error_code: 400, description: WIDGET_NOT_ALLOWED } as never
        }
        const body = payload as { chat_id: number }
        return { ok: true, result: { message_id: 1, date: 1, chat: { id: body.chat_id, type: 'private' } } } as never
    })
    bot.use(fakeT)
    bot.use(start)
    bot.use(dice)
    return { bot, calls }
}

let updateId = 0
function command(text: string, chat: { id: number; type: 'private' | 'group' | 'supergroup' }) {
    const command = text.split(' ')[0]
    return {
        update_id: ++updateId,
        message: {
            message_id: updateId,
            date: 1,
            text,
            entities: [{ type: 'bot_command' as const, offset: 0, length: command.length }],
            from: { id: 42, is_bot: false, first_name: 'Ada', language_code: 'es' },
            chat: chat.type === 'private' ? { id: chat.id, type: 'private' as const, first_name: 'Ada' } : { id: chat.id, type: chat.type, title: 'Table' },
        },
    } as never
}

const PRIVATE = { id: 42, type: 'private' as const }
const GROUP = { id: -100123, type: 'supergroup' as const }

test('/dice in a private chat sends the minified widget with a caption and no queries', async () => {
    const { bot, calls } = setup()
    await bot.handleUpdate(command('/dice', PRIVATE))

    assert.deepEqual(calls.map((c) => c.method), ['sendWidget'])
    const { payload } = calls[0]
    assert.equal(payload.chat_id, PRIVATE.id)
    assert.equal(payload.html, DICE_WIDGET_HTML)
    assert.equal(payload.caption, enMessages.dice_caption)
    assert.equal(payload.allow_queries, undefined, 'rolls happen in the widget; the bot takes no widget_query')
})

test('/dice in a group sends the native die with a deep link to the private widget', async () => {
    const { bot, calls } = setup()
    await bot.handleUpdate(command('/dice', GROUP))

    assert.deepEqual(calls.map((c) => c.method), ['sendDice'])
    const { payload } = calls[0]
    assert.equal(payload.chat_id, GROUP.id)
    assert.equal(payload.emoji, '🎲')
    const button = payload.reply_markup.inline_keyboard[0][0]
    assert.equal(button.text, enMessages.dice_open_private)
    assert.equal(button.url, `https://t.me/${BOT_USERNAME}?start=${DICE_START_PAYLOAD}`)
})

test('/dice@botname in a group is handled too', async () => {
    const { bot, calls } = setup()
    await bot.handleUpdate(command(`/dice@${BOT_USERNAME}`, GROUP))
    assert.deepEqual(calls.map((c) => c.method), ['sendDice'])
})

test('a rejected widget sends nothing else and logs one line with the context to diagnose it', async (t) => {
    const errors: string[] = []
    t.mock.method(logger, 'error', (message: unknown) => { errors.push(String(message)) })
    const info = t.mock.method(logger, 'info', () => {})
    const { bot, calls } = setup({ widgetError: true })
    await bot.handleUpdate(command('/dice', PRIVATE))

    assert.deepEqual(calls.map((c) => c.method), ['sendWidget'], 'no native-dice fallback: the widget is the feature')
    assert.equal(info.mock.callCount(), 0)
    assert.equal(errors.length, 1)
    const [line] = errors
    for (const expected of [
        '[dice] sendWidget failed',
        `400 ${WIDGET_NOT_ALLOWED}`,
        `bot=@${BOT_USERNAME}(999)`,
        `chat=${PRIVATE.id}(private)`,
        'user=42(lang=es,premium=false)',
        'api=https://api.telegram.org',
    ]) assert.ok(line.includes(expected), `log line lacks "${expected}": ${line}`)
    assert.match(line, /html=\d+B zlib9=\d+B/)
    assert.ok(!line.includes('dice-test-token'), 'never log the bot token')
    assert.ok(!line.includes('<style>'), 'never log the widget HTML')
})

test('a sent widget is logged once at info level', async (t) => {
    const info = t.mock.method(logger, 'info', () => {})
    const { bot } = setup()
    await bot.handleUpdate(command('/dice', PRIVATE))
    assert.equal(info.mock.callCount(), 1)
    assert.match(String(info.mock.calls[0].arguments[0]), /^\[dice\] widget sent: bot=@dicebot chat=42 message=1$/)
})

test('/start dice (the group deep link) opens the widget instead of the greeting', async () => {
    const { bot, calls } = setup()
    await bot.handleUpdate(command(`/start ${DICE_START_PAYLOAD}`, PRIVATE))
    assert.deepEqual(calls.map((c) => c.method), ['sendWidget'])
})

test('plain /start still sends the greeting', async () => {
    const { bot, calls } = setup()
    await bot.handleUpdate(command('/start', PRIVATE))
    assert.deepEqual(calls.map((c) => c.method), ['sendMessage'])
})

test('dice strings and help entry exist in every locale', () => {
    for (const messages of [enMessages, esMessages] as Array<Record<string, string>>) {
        assert.ok(messages.dice_caption?.length > 0 && messages.dice_caption.length <= 1024, 'caption is 0-1024 chars')
        assert.ok(messages.dice_open_private?.length > 0)
        assert.match(messages.help_msg, /<code>\/dice<\/code>/)
    }
})
