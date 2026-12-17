// Match recurring travel topics, not the rating of the entire review.
// A high-rated outing can still mention a problem with collection or check-in.
const topics = [
  { label: 'Valley views', pattern: /\b(?:valley views?|views? (?:of|over) the valley)\b/ },
  { label: 'Safety', pattern: /\bsafety\b/ },
  { label: 'Value for money', pattern: /\bvalue for money\b/ },
  { label: 'Facilities', pattern: /\bfacilities\b/ },
  { label: 'Sunrise views', pattern: /\bsunrise\b/ },
  { label: 'Helpful guide', pattern: /\b(?:friendly|great|helpful|patient|excellent|knowledgeable|amazing) guides?\b|\bguides? (?:was |were |made |really )?(?:patient|helpful|friendly|excellent|knowledgeable|explained|.{0,35}\beasy)\b/ },
  { label: 'On-time pickup', pattern: /\b(?:on[- ]time pick[- ]?up|pick[- ]?up (?:was )?on time)\b/ },
  { label: 'Late pickup', concern: true, pattern: /\b(?:late|delay\w*)\b.{0,30}\bpick[- ]?up\b|\bpick[- ]?up\b.{0,30}\b(?:late|delay\w*)\b/ },
  { label: 'Check-in wait', concern: true, pattern: /\b(?:wait\w*|queue\w*|delay\w*)\b.{0,40}\bcheck[- ]?in\b|\bcheck[- ]?in\b.{0,40}\b(?:wait\w*|queue\w*|delay\w*|long|slow)\b/ },
  { label: 'Weather issues', concern: true, pattern: /\b(?:cloudy|foggy|poor visibility|bad weather|heavy rain|rained out)\b/ },
] as const;

export class ReviewSummary {
  private distribution = [0, 0, 0, 0, 0];
  private mentions = topics.map(() => 0);

  add(review: { rating: number; title: string | null; comment: string | null; topics?: string[] }) {
    this.distribution[review.rating - 1]++;
    const text = [review.title, review.comment, ...(review.topics ?? [])].filter(Boolean).join('. ').toLowerCase()
      .replace(/\b(?:no|never|not|without|wasn't|weren't|didn't)\s+(?:any |a |very )?(?:wait\w*|delays?|queues?|late|helpful|friendly|great|patient|easy)\b/g, '');
    topics.forEach(({ pattern }, i) => {
      if (pattern.test(text)) this.mentions[i]++;
    });
  }

  result() {
    const count = this.distribution.reduce((sum, n) => sum + n, 0);
    const points = this.distribution.reduce((sum, n, i) => sum + n * (i + 1), 0);
    return {
      count,
      average: count ? points / count : null,
      distribution: this.distribution,
      topics: topics.map((topic, i) => ({
        label: topic.label, count: this.mentions[i], concern: 'concern' in topic,
      })).filter(topic => topic.count >= 2).sort((a, b) => b.count - a.count),
    };
  }
}
