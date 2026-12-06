import { Composer, InlineKeyboard } from 'grammy'
import { logger } from '../../utils/logger'
import { DICE_WIDGET_HTML } from '../dice/widget.generated'
import type { MyContext } from '../types'

/** Deep-link payload: https://t.me/<bot>?start=dice opens the widget in the private chat. */
export const DICE_START_PAYLOAD = 'dice'

/**
 * Sends the dice widget (Bot API 10.4 HTML widget). Rolls happen inside the
 * widget, so it is sent without allow_queries and the bot never gets
 * widget_query updates for it. Telegram currently accepts widgets only in
 * private chats, so groups get the native dice plus a link to the private chat.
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
        await ctx.replyWithWidget(DICE_WIDGET_HTML, { caption: ctx.t('dice_caption') as string })
    }
    catch (error) {
        // Old API server (TG_API), client-side rollout or a widget rejected by the
        // server: the user still gets a die.
        logger.error('[dice] sendWidget failed, falling back to native dice')
        logger.error(error)
        await ctx.replyWithDice('🎲')
    }
}

const dice = new Composer<MyContext>()

dice.command('dice', async (ctx) => {
    await sendDiceWidget(ctx).catch((error) => logger.error(error))
})

export default dice
