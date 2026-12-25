// The Neural Net tab: the self-learning engine's live dashboard, laid out
// after the owner's reference design. Lazy-loaded with its tab.
import { Guard } from '../ErrorBoundary'
import { DashHead } from '../DashHead'
import { NeuralChartCard } from './NeuralChart'
import {
  AiInsights,
  AiSentiment,
  BrainCard,
  Journal,
  LearningLog,
  NextGoals,
  NnFooter,
  NnHeader,
  NnMultiTf,
  NnVolumeProfile,
  PredictionCard,
  RecentTrades,
} from './NeuralViews'

export function NeuralDashboard() {
  return (
    <div className="nn-page">
      <DashHead zone="analytics" name="Neural Net" sub="The self-learning engine live: prediction, sentiment, trades and what it learned" />
      <Guard name="Neural header"><NnHeader /></Guard>
      <div className="nn-row nn-row-a">
        <Guard name="Neural chart"><NeuralChartCard /></Guard>
        <Guard name="AI prediction"><PredictionCard /></Guard>
        <Guard name="AI sentiment"><AiSentiment /></Guard>
        <Guard name="AI insights"><AiInsights /></Guard>
      </div>
      <div className="nn-row nn-row-b">
        <Guard name="Volume profile"><NnVolumeProfile /></Guard>
        <Guard name="Multi-timeframe"><NnMultiTf /></Guard>
        <Guard name="Recent trades"><RecentTrades /></Guard>
      </div>
      <div className="nn-row nn-row-c">
        <Guard name="Learning log"><LearningLog /></Guard>
        <Guard name="Journal"><Journal /></Guard>
        <Guard name="Next goals"><NextGoals /></Guard>
        <Guard name="Brain"><BrainCard /></Guard>
      </div>
      <NnFooter />
    </div>
  )
}
