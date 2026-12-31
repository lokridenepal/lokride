import React, { useState } from 'react';
import { Star } from 'lucide-react';
import { t } from '@/src/i18n/en';

interface RatingFormProps {
  title: string;
  subtitle?: string;
  submitting: boolean;
  onSubmit: (score: number, comment: string) => Promise<void>;
}

export const RatingForm: React.FC<RatingFormProps> = ({
  title,
  subtitle,
  submitting,
  onSubmit,
}) => {
  const [score, setScore] = useState(5);
  const [comment, setComment] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSubmit(score, comment.trim());
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <h3 className="text-base font-semibold text-slate-900">{title}</h3>
        {subtitle && <p className="text-sm text-slate-500 mt-0.5">{subtitle}</p>}
      </div>

      <div className="flex items-center gap-1" role="radiogroup" aria-label={title}>
        {[1, 2, 3, 4, 5].map((val) => {
          const active = val <= score;
          return (
            <button
              key={val}
              type="button"
              onClick={() => setScore(val)}
              aria-label={`${val} star${val > 1 ? 's' : ''}`}
              aria-pressed={active}
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl hover:bg-slate-100 transition-colors"
            >
              <Star
                className={`w-7 h-7 transition-colors ${
                  active ? 'fill-amber-500 text-amber-500' : 'text-slate-300'
                }`}
              />
            </button>
          );
        })}
        <span className="ml-2 text-sm font-mono tabular-nums font-medium text-slate-700">
          {score}/5
        </span>
      </div>

      <textarea
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        maxLength={500}
        rows={2}
        placeholder={t.passenger.rateCommentPlaceholder}
        className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 resize-none"
      />

      <button
        type="submit"
        disabled={submitting}
        className="w-full min-h-[48px] rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 disabled:opacity-60 transition-colors"
      >
        {submitting ? t.common.saving : t.passenger.submitRatingBtn}
      </button>
    </form>
  );
};
