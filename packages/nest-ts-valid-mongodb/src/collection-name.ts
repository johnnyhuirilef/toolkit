import { MongoConfigurationError } from '@code-lovers/nest-mongo';
import { pluralize } from 'inflection';

const WORDS = /[A-Z]{2,}(?=[A-Z][a-z]+[0-9]*|\b)|[A-Z]?[a-z]+[0-9]*|[A-Z]|[0-9]+/g;

// Existing databases were named by these rules, so changing them would point models at empty
// collections.
export const getCollectionName = (modelName: string): string => {
  const words = modelName.match(WORDS);
  if (words === null)
    throw new MongoConfigurationError(`"${modelName}" is not a valid collection name.`);
  return pluralize(words.map((word) => word.toLowerCase()).join('_'));
};
