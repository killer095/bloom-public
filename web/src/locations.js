export const placeId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function locationFor(state, value, person = value.person) {
  const id = value.place || state.people.find((profile) => profile.id === person)?.place;
  return state.places?.find((place) => place.id === id);
}

export function atLocation(state, value, selected, person) {
  if (!selected) return true;
  const place = locationFor(state, value, person);
  return place ? place.id === selected : !person && ['everyone', 'anyone'].includes(value.person);
}
