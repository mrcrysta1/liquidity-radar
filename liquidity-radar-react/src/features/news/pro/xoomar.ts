// Xoomar economic-calendar feed, in the shape the assistant's calendar answer
// reads (features/chat/chat.ts). The on-page calendar uses forexFactory.ts.
import { jgetProxied } from '../../../api/client'

export interface XoomarEvent {
  title: string
  country: string
  impact: 'High' | 'Medium' | 'Low'
  date: string | null
  time: string
  actual: unknown
  forecast: string
  previous: unknown
}

export async function fetchFromXoomar(): Promise<XoomarEvent[]> {
  const d = (await jgetProxied('https://xoomar.com/api/markets/calendar', { to: 12000 })) as {
    data?: Array<Record<string, unknown>>
  }
  if (!d || !d.data || !d.data.length) throw new Error('xoomar empty')
  return d.data.map(function (e): XoomarEvent {
    return {
      title: (e.eventName as string) || 'Unknown',
      country: 'US',
      impact:
        e.importance === 'high'
          ? 'High'
          : e.importance === 'med' || e.importance === 'medium'
            ? 'Medium'
            : 'Low',
      date: (e.scheduledAt as string) || null,
      time: '',
      actual: e.actual || '',
      forecast: '',
      previous: e.previous || '',
    }
  })
}
