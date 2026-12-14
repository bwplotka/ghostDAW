import {int} from "@opendaw/lib-std"

export namespace GhostRenderer {
    const BadgeText = "GHOST"

    const measureBadge = (context: CanvasRenderingContext2D, dpr: number): {
        readonly badgeFont: int
        readonly padX: number
        readonly badgeWidth: number
    } => {
        const badgeFont = Math.max(7, Math.round(8 * dpr))
        const padX = 4 * dpr
        context.save()
        context.font = `700 ${badgeFont}px sans-serif`
        const badgeWidth = context.measureText(BadgeText).width + padX * 2
        context.restore()
        return {badgeFont, padX, badgeWidth}
    }

    export const reservedBadgeWidth = (context: CanvasRenderingContext2D, width: int, dpr: number): number => {
        const {badgeWidth} = measureBadge(context, dpr)
        return width >= badgeWidth + 16 * dpr ? badgeWidth + 6 * dpr : 0
    }

    export const paintOverlay = (context: CanvasRenderingContext2D,
                                 x0: int,
                                 width: int,
                                 labelHeight: number,
                                 height: int,
                                 dpr: number,
                                 muted: boolean): void => {
        const strokeWidth = Math.max(1, Math.round(1.5 * dpr))
        const inset = strokeWidth / 2
        const contentHeight = Math.max(0, height - labelHeight)
        const strokeColor = muted ? "rgba(160, 185, 200, 0.55)" : "rgba(105, 225, 255, 0.9)"
        const tintColor = muted ? "rgba(160, 185, 200, 0.06)" : "rgba(105, 225, 255, 0.1)"
        context.save()
        context.fillStyle = tintColor
        if (contentHeight > 0) {context.fillRect(x0, labelHeight, width, contentHeight)}
        context.strokeStyle = strokeColor
        context.lineWidth = strokeWidth
        context.setLineDash([4 * dpr, 3 * dpr])
        context.strokeRect(x0 + inset, inset, Math.max(0, width - strokeWidth), Math.max(0, height - strokeWidth))
        context.setLineDash([])
        const {badgeFont, padX, badgeWidth} = measureBadge(context, dpr)
        if (width >= badgeWidth + 16 * dpr && labelHeight > 0) {
            const badgeHeight = Math.min(labelHeight, Math.max(badgeFont + 2 * dpr, labelHeight - 4 * dpr))
            const badgeX = x0 + width - badgeWidth - 3 * dpr
            const badgeY = Math.max(0, (labelHeight - badgeHeight) / 2)
            context.font = `700 ${badgeFont}px sans-serif`
            context.fillStyle = muted ? "rgba(160, 185, 200, 0.3)" : "rgba(105, 225, 255, 0.25)"
            context.fillRect(badgeX, badgeY, badgeWidth, badgeHeight)
            context.fillStyle = strokeColor
            context.textBaseline = "middle"
            context.fillText(BadgeText, badgeX + padX, badgeY + badgeHeight / 2)
        }
        context.restore()
    }
}
