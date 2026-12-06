import { deflateSync } from 'node:zlib'
import { Composer, GrammyError, HttpError, InlineKeyboard } from 'grammy'
import { logger } from '../../utils/logger'
import { tgAPI } from '../../config/constants'
import { DICE_WIDGET_HTML } from '../dice/widget.generated'
import type { MyContext } from '../types'

/** Deep-link payload: https://t.me/<bot>?start=dice opens the widget in the private chat. */
export const DICE_START_PAYLOAD = 'dice'

// Sizes Telegram checks (32768 raw, 4096 after zlib -9), computed once so a
// rejection log shows whether the payload was near a limit.
const WIDGET_BYTES = Buffer.byteLength(DICE_WIDGET_HTML)
const WIDGET_ZLIB_BYTES = deflateSync(Buffer.from(DICE_WIDGET_HTML), { level: 9 }).length

/** Origin of the Bot API server in use, never the token-bearing URL. */
function apiOrigin(): string {
    try {
        return new URL(tgAPI).origin
    }
    catch {
        return 'invalid TG_API'
    }
}

/**
 * One line with everything needed to tell apart the causes of a widget
 * rejection: Telegram's code (e.g. INPUT_MEDIA_WIDGET_NOT_ALLOWED, which the
 * docs do not list), which bot sent it (main bot or a clone), the chat and
 * user, the API server (an outdated TG_API server lacks sendWidget) and the
 * payload size.
 */
export function describeWidgetFailure(ctx: MyContext, error: unknown): string {
    const parts: string[] = []
    if (error instanceof GrammyError) {
        parts.push(`${error.error_code} ${error.description}`)
    }
    else if (error instanceof HttpError) {
        parts.push(`network error: ${error.message}`)
    }
    else {
        parts.push(error instanceof Error ? error.message : String(error))
    }
    parts.push(
        `bot=@${ctx.me?.username ?? '?'}(${ctx.me?.id ?? '?'})`,
        `chat=${ctx.chat?.id ?? '?'}(${ctx.chat?.type ?? '?'})`,
        `user=${ctx.from?.id ?? '?'}(lang=${ctx.from?.language_code ?? '?'},premium=${ctx.from?.is_premium === true})`,
        `update=${ctx.update.update_id}`,
        `api=${apiOrigin()}`,
        `html=${WIDGET_BYTES}B zlib9=${WIDGET_ZLIB_BYTES}B`,
    )
    return `[dice] sendWidget failed: ${parts.join(' | ')}`
}

/**
 * Sends the dice widget (Bot API 10.4 HTML widget). Rolls happen inside the
 * widget, so it is sent without allow_queries and the bot never gets
 * widget_query updates for it. Telegram currently accepts widgets only in
 * private chats, so groups get the native dice plus a link to the private chat.
 * A rejected widget is not replaced by anything: the widget is the feature, so
 * the failure is logged loudly instead of hidden behind a native die.
 */
export async function sendDiceWidget(ctx: MyContext): Promise<void> {
    if (ctx.chat?.type !== 'private') {
        const keyboard = new InlineKeyboard().url(
            ctx.t('dice_open_private') as string,
            `https://t.me/${ctx.me.username}?start=${DICE_START_PAYLOAD}`,
        )
        await ctx.replyWithDice('🎲', { reply_markup: keyboard })
        return
    }

    try {
        const message = await ctx.replyWithWidget(DICE_WIDGET_HTML, { caption: ctx.t('dice_caption') as string })
        logger.info(`[dice] widget sent: bot=@${ctx.me.username} chat=${ctx.chat.id} message=${message.message_id}`)
    }
    catch (error) {
        logger.error(describeWidgetFailure(ctx, error))
    }
}

const dice = new Composer<MyContext>()

dice.command('dice', async (ctx) => {
    await sendDiceWidget(ctx).catch((error) => logger.error(error))
})

export default dice
