// The home course's current topology with every station and leg renamed. Keep the optional
// check hint absent here as in the committed bundle; synthetic tests exercise the hint itself.
export const rankedCourse = {
  start: 'aster', end: ['mallow', 'zinnia'],
  stations: { aster: {}, borage: {}, crocus: {}, dahlia: {}, gentian: {}, mallow: {}, orchid: {}, zinnia: {} },
  legs: {
    antelope: { from: ['aster'], to: ['borage', 'orchid'] },
    badger: { from: ['borage', 'dahlia', 'crocus', 'gentian'], to: ['borage', 'dahlia', 'crocus', 'gentian', 'mallow'] },
    caribou: { from: ['borage', 'dahlia', 'crocus'], to: 'crocus' },
    dormouse: { from: ['dahlia'], to: 'crocus' },
    echidna: { from: ['crocus', 'borage', 'dahlia', 'gentian'], to: ['dahlia', 'mallow'] },
    gazelle: { from: ['crocus', 'dahlia'], to: 'gentian' },
    ibex: { from: ['crocus', 'gentian'], to: ['crocus', 'gentian', 'mallow'] },
    jerboa: { from: ['aster', 'borage', 'dahlia', 'crocus', 'gentian'], reconciles: { to: { borage: 'caribou' } } },
    kinkajou: { from: ['borage', 'crocus', 'dahlia', 'gentian'], to: ['crocus', 'dahlia', 'gentian'] },
    lemur: { from: ['orchid'], to: ['zinnia', 'aster'] },
    marmot: { from: ['aster'], to: 'borage' },
    numbat: { from: ['borage', 'dahlia', 'crocus'], to: 'crocus' },
    ocelot: { from: ['borage', 'crocus', 'dahlia'], to: 'dahlia' },
    pangolin: { from: ['aster', 'borage', 'dahlia', 'crocus', 'gentian'], to: 'mallow' },
  },
};
