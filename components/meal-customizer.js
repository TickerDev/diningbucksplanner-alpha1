import {
  analyzeItemAllergens,
  buildCalculateGroupsPayload,
  buildNutritionFactsModel,
  catalogErrorMessage,
  createDefaultSelectionsState,
  diningClient,
  diningInfoLink,
  formatAllergenName,
  formatCatalogPrice,
  formatPrice,
  isDietaryPreferenceKey,
  locationMenuLink,
} from '../js/dining-data.js';
import { addPlannedMeal, localDateString, parseLocalDate } from '../js/meal-plan-store.js';

const MENU_STATE_KEY = 'dining-location-menu-view-v1';

function formatQuantity(value) {
  if (!Number.isFinite(value)) return '1';
  if (Number.isInteger(value)) return String(value);
  return String(Math.round(value * 1000) / 1000);
}

function placementKey(placement, index) {
  return `${placement.locationId}::${placement.stationId ?? 'direct'}::${index}`;
}

function resolveSavedMenuReturn(expectedLocationId) {
  try {
    const raw = sessionStorage.getItem(MENU_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.menuUrl === 'string' && parsed.menuUrl) {
      const url = new URL(parsed.menuUrl, location.href);
      if (url.origin === location.origin && url.pathname.endsWith('location-menu.html')) {
        if (!expectedLocationId || parsed.locationId === expectedLocationId) {
          return {
            href: `location-menu.html${url.search}`,
            label: parsed.locationName ? `← Back to ${parsed.locationName} Menu` : '← Back to Location Menu',
          };
        }
      }
    }
  } catch {
    // Ignore storage read errors.
  }
  return null;
}

export default ({ props, state, resource, effect, onCleanup, emit, refs }) => {
  const urlParams = new URLSearchParams(location.search);
  const urlItemId = urlParams.get('item') ?? '';
  const urlLocationId = urlParams.get('location') ?? '';
  const urlStationId = urlParams.get('station') ?? '';
  const urlFrom = urlParams.get('from') ?? '';
  const urlDiningId = urlParams.get('diningId') ?? '';

  state.activeItemId = '';
  state.resetVersion = 0;
  state.servings = 1;
  state.servingsInput = '1';
  state.selectionsByGroup = {};
  state.hasCustomEdits = false;
  state.calcResult = null;
  state.calcPending = false;
  state.calcError = '';
  state.planDate = localDateString();
  state.selectedPlacementKey = '';
  state.addedMessage = '';
  state.addedDate = '';

  let calcController = null;
  let calcSeq = 0;

  const isStandaloneMode = () => props.standalone === 'true' || props.standalone === true;
  const resolveItemId = () => (isStandaloneMode() ? (props.itemid || urlItemId) : props.itemid);
  const resolveLocationId = () => (isStandaloneMode() ? (props.locationid || urlLocationId) : props.locationid);

  const itemResource = resource(
    () => resolveItemId() || null,
    (id, { signal }) => (id ? diningClient().getCatalogItem(id, { signal }) : null),
    { initialValue: null, onError() {} },
  );

  function abortCalculation() {
    if (calcController) {
      calcController.abort();
      calcController = null;
    }
  }

  onCleanup(() => {
    abortCalculation();
  });

  function runCalculation(item) {
    if (!item) return;
    abortCalculation();
    const requestId = ++calcSeq;
    const controller = new AbortController();
    calcController = controller;
    state.calcPending = true;
    state.calcError = '';

    const mealConfig = {
      itemId: item.id,
      servings: state.servings,
    };
    if (item.isCustomizable && Array.isArray(item.groups) && item.groups.length > 0) {
      mealConfig.groups = buildCalculateGroupsPayload(item.groups, state.selectionsByGroup);
    }

    diningClient()
      .calculateMeal([mealConfig], { signal: controller.signal })
      .then(result => {
        if (requestId !== calcSeq) return;
        state.calcResult = result;
        state.calcPending = false;
        state.calcError = '';
      })
      .catch(error => {
        if (error?.name === 'AbortError' || requestId !== calcSeq) return;
        state.calcPending = false;
        state.calcError = catalogErrorMessage(error, 'Could not recalculate nutrition.');
      });
  }

  effect(() => {
    const targetId = resolveItemId();
    const item = itemResource.value;
    if (!item || item.id !== targetId) return;
    if (state.activeItemId === item.id) return;

    abortCalculation();
    calcSeq++;
    state.activeItemId = item.id;
    state.servings = 1;
    state.servingsInput = '1';
    state.selectionsByGroup = createDefaultSelectionsState(item.groups);
    state.resetVersion += 1;
    state.hasCustomEdits = false;
    state.calcResult = null;
    state.calcPending = false;
    state.calcError = '';
    state.addedMessage = '';
    state.addedDate = '';

    if (isStandaloneMode()) {
      document.title = `${item.name} | Your Dining Bucks Planner`;
    }

    const placements = item.placements ?? [];
    const targetLoc = resolveLocationId();
    let matchedIndex = 0;
    if (targetLoc && placements.length) {
      const idx = placements.findIndex(
        p => p.locationId === targetLoc || (p.diningLocationIds ?? []).includes(targetLoc),
      );
      if (idx >= 0) matchedIndex = idx;
    }
    state.selectedPlacementKey = placements.length ? placementKey(placements[matchedIndex], matchedIndex) : '';

    if (!isStandaloneMode() && refs.panel && typeof refs.panel.focus === 'function') {
      refs.panel.focus({ preventScroll: false });
    }
  });

  const savedMenuReturn = resolveSavedMenuReturn(urlLocationId);

  return {
    props: {
      standalone: { type: 'string', default: '' },
      itemid: { type: 'string', default: '' },
      locationid: { type: 'string', default: '' },
    },
    events: ['close-customizer', 'meal-added'],
    state: { itemResource },
    computed: {
      isStandalone() {
        return isStandaloneMode();
      },
      effectiveItemId() {
        return resolveItemId();
      },
      backHref() {
        if (urlFrom === 'location' && urlDiningId) {
          return diningInfoLink(urlDiningId);
        }
        if (savedMenuReturn) {
          return savedMenuReturn.href;
        }
        if (urlLocationId) {
          return locationMenuLink(urlLocationId, { station: urlStationId });
        }
        return 'food-catalog.html';
      },
      backLabel() {
        if (urlFrom === 'location' && urlDiningId) {
          return '← Back to Dining Location';
        }
        if (savedMenuReturn) {
          return savedMenuReturn.label;
        }
        if (this.activePlacement?.locationName && urlLocationId) {
          return `← Back to ${this.activePlacement.locationName} Menu`;
        }
        return '← Explore Campus Menus';
      },
      item() {
        const value = this.itemResource.value;
        const targetId = resolveItemId();
        return value && value.id === targetId ? value : null;
      },
      loadErrorMessage() {
        return catalogErrorMessage(this.itemResource.error, 'Could not load this menu item.');
      },
      placementViews() {
        const item = this.item;
        if (!item) return [];
        return (item.placements ?? []).map((p, index) => {
          const priceText = p.scrapedMatch?.price
            ? (p.scrapedMatch.priceUnit ? `${p.scrapedMatch.price} ${p.scrapedMatch.priceUnit}` : p.scrapedMatch.price)
            : 'Price not listed';
          const parts = [priceText];
          if (p.scrapedMatch?.rotation) parts.push(p.scrapedMatch.rotation);
          if (p.scrapedMatch?.availabilityText) parts.push(p.scrapedMatch.availabilityText);
          const href = locationMenuLink(p.locationId, { station: p.stationId || '' });
          return {
            key: placementKey(p, index),
            locationId: p.locationId,
            locationName: p.locationName,
            stationName: p.stationName,
            href,
            priceCents: Number.isSafeInteger(p.scrapedMatch?.priceCents) && !p.scrapedMatch?.priceUnit
              ? p.scrapedMatch.priceCents
              : null,
            priceText,
            metaLine: parts.join(' · '),
            optionLabel: p.stationName ? `${p.locationName} — ${p.stationName} (${priceText})` : `${p.locationName} (${priceText})`,
          };
        });
      },
      activePlacement() {
        return this.placementViews.find(p => p.key === this.selectedPlacementKey) ?? this.placementViews[0] ?? null;
      },
      displayPrice() {
        if (!this.item) return 'Price not listed';
        const placement = this.activePlacement;
        if (placement && placement.priceText !== 'Price not listed') {
          if (this.servings !== 1 && Number.isSafeInteger(placement.priceCents)) {
            const totalCents = Math.round(placement.priceCents * this.servings);
            return `${formatPrice(totalCents)} (${placement.priceText} × ${formatQuantity(this.servings)})`;
          }
          return placement.priceText;
        }
        const summary = formatCatalogPrice(this.item);
        if (summary !== 'Price not listed' && this.servings !== 1 && Number.isSafeInteger(this.item.priceCents) && !this.item.priceUnit) {
          const totalCents = Math.round(this.item.priceCents * this.servings);
          return `${formatPrice(totalCents)} (${summary} × ${formatQuantity(this.servings)})`;
        }
        return summary;
      },
      hasListedPrice() {
        return this.displayPrice !== 'Price not listed';
      },
      canReset() {
        return this.hasCustomEdits || this.servings !== 1;
      },
      activeCalcLine() {
        const line = this.calcResult?.items?.[0];
        return line && this.item && line.itemId === this.item.id ? line : null;
      },
      activeNutrition() {
        if (this.activeCalcLine) return this.activeCalcLine.nutrition;
        return this.item?.defaultNutrition ?? null;
      },
      nutritionFacts() {
        return buildNutritionFactsModel(this.activeNutrition);
      },
      needsIngredientSelection() {
        if (!this.item || !this.item.isCustomizable) return false;
        return this.activeSelectionsList.length === 0;
      },
      servingSummary() {
        const item = this.item;
        if (!item) return '';
        const parts = [];
        const servingText = `${formatQuantity(this.servings)} ${this.servings === 1 ? 'serving' : 'servings'}`;
        parts.push(servingText);
        if (item.servingUnit) {
          const qty = Number.isFinite(item.servingUnitQuantity) ? `${formatQuantity(item.servingUnitQuantity)} ` : '';
          parts.push(`${qty}${item.servingUnit}`.trim());
        }
        const weightGrams = this.activeCalcLine
          ? this.activeCalcLine.servingWeightGrams
          : item.servingWeightGrams;
        if (Number.isFinite(weightGrams) && weightGrams > 0) {
          parts.push(`${Math.round(weightGrams)}g`);
        }
        return parts.join(' · ');
      },
      groupViews() {
        const item = this.item;
        if (!item || !Array.isArray(item.groups) || !item.groups.length) return [];

        return item.groups.map(group => {
          const selectedEntries = this.selectionsByGroup?.[group.id] ?? [];
          const selectedMap = new Map(selectedEntries.map(entry => [entry.modifierId, entry]));
          const isSingle = group.selectionMode === 'single';
          const atMaxSelections = !isSingle && group.maxSelections !== null && selectedEntries.length >= group.maxSelections;

          let constraintSummary = 'Select any';
          if (group.disallowUserChange) {
            constraintSummary = 'Default items only (remove or adjust quantity)';
          } else if (isSingle) {
            constraintSummary = 'Choose up to 1';
          } else if (group.maxSelections !== null) {
            constraintSummary = `Choose up to ${group.maxSelections}`;
          }

          const helperParts = [];
          if (group.divideEvenly) helperParts.push('Portion divided evenly when multiple are selected');
          if (group.portionsEnabled) helperParts.push('Choose portion size');
          const helperNote = helperParts.join(' · ');

          const selectionTally = group.maxSelections !== null
            ? `${selectedEntries.length} / ${group.maxSelections} selected`
            : `${selectedEntries.length} selected`;

          const choices = (group.choices ?? []).map(choice => {
            const selectedEntry = selectedMap.get(choice.modifierId) ?? null;
            const isSelected = Boolean(selectedEntry);
            const lockedOut = group.disallowUserChange && !choice.isDefault;
            const limitBlocked = !isSelected && atMaxSelections;
            const isDisabled = lockedOut || limitBlocked;

            const maxQty = choice.maxQuantity ?? 100;
            const currentQty = selectedEntry ? selectedEntry.quantity : choice.defaultQuantity;
            const showPortionControl = Boolean(group.portionsEnabled && group.portions?.length);
            const showQuantityControl = !showPortionControl && maxQty > 1;

            const metaParts = [];
            const cal = choice.nutritionSummary?.calories;
            if (Number.isFinite(cal)) metaParts.push(`${Math.round(cal)} cal`);
            if (choice.servingUnit) {
              const unitQty = Number.isFinite(choice.servingUnitQuantity) ? `${formatQuantity(choice.servingUnitQuantity)} ` : '';
              metaParts.push(`${unitQty}${choice.servingUnit}`.trim());
            }
            const choiceAllergens = (choice.allergens?.contains ?? []).filter(key => !isDietaryPreferenceKey(key));
            if (choiceAllergens.length) {
              metaParts.push(`Contains: ${choiceAllergens.map(formatAllergenName).join(', ')}`);
            }
            if (choice.maxQuantity !== null && choice.maxQuantity > 1 && !showPortionControl) {
              metaParts.push(`Max ${choice.maxQuantity}`);
            }

            return {
              modifierId: choice.modifierId,
              name: choice.name,
              isDefault: choice.isDefault,
              isSelected,
              isDisabled,
              showPortionControl,
              showQuantityControl,
              selectedPortionId: selectedEntry?.portionId ?? (group.portions?.find(p => p.isDefault)?.id ?? group.portions?.[0]?.id ?? ''),
              portionControlId: `portion-${group.id}-${choice.modifierId}`,
              quantityDisplay: formatQuantity(currentQty),
              canDecrement: currentQty > 1,
              canIncrement: currentQty < maxQty,
              metaLine: metaParts.join(' · '),
            };
          });

          return {
            id: group.id,
            renderKey: `${item.id}-${group.id}-${this.resetVersion}`,
            name: group.name,
            description: group.description,
            disallowUserChange: group.disallowUserChange,
            helperNote,
            portions: group.portions ?? [],
            isSingle,
            radioName: `catalog-group-${item.id}-${group.id}`,
            noneSelected: selectedEntries.length === 0,
            constraintSummary,
            selectionTally,
            choices,
          };
        });
      },
      activeSelectionsList() {
        if (this.activeCalcLine && Array.isArray(this.activeCalcLine.selections)) {
          return this.activeCalcLine.selections.map((sel, index) => {
            const parts = [];
            if (sel.groupName) parts.push(sel.groupName);
            if (sel.portionName) {
              parts.push(sel.portionName);
            } else {
              parts.push(`Qty ${formatQuantity(sel.quantity)}`);
            }
            if (Number.isFinite(sel.divideEvenlyFactor) && sel.divideEvenlyFactor < 0.9999) {
              parts.push(`shared portion (${Math.round(sel.divideEvenlyFactor * 100)}%)`);
            }
            if (Number.isFinite(sel.nutritionSummary?.calories)) {
              parts.push(`${Math.round(sel.nutritionSummary.calories)} cal`);
            }
            return {
              key: `${sel.groupId ?? 'g'}-${sel.modifierId}-${index}`,
              name: sel.name,
              detail: parts.join(' · '),
            };
          });
        }
        const defaults = this.item?.defaultSelections ?? [];
        return defaults.map((def, index) => ({
          key: `${def.groupId ?? 'd'}-${def.modifierId}-${index}`,
          name: def.name,
          detail: `Default · Qty ${formatQuantity(def.quantity)}`,
        }));
      },
      allergenAnalysis() {
        return analyzeItemAllergens(this.item, this.activeCalcLine);
      },
      dietaryLabels() {
        return this.allergenAnalysis.dietaryLabels;
      },
      ingredientNotes() {
        return this.allergenAnalysis.ingredientNotes;
      },
      ingredientStatements() {
        if (this.activeCalcLine && Array.isArray(this.activeCalcLine.ingredientStatements)) {
          return this.activeCalcLine.ingredientStatements.map((text, idx) => ({ key: `calc-${idx}`, text }));
        }
        const item = this.item;
        if (!item) return [];
        const unique = [];
        const pushUnique = text => {
          if (typeof text === 'string' && text.trim() && !unique.includes(text.trim())) {
            unique.push(text.trim());
          }
        };
        pushUnique(item.ingredientStatement);
        for (const def of item.defaultSelections ?? []) {
          pushUnique(def.ingredientStatement);
        }
        return unique.map((text, idx) => ({ key: `def-${idx}`, text }));
      },
      plannerPreviewSummary() {
        if (!this.item) return '';
        const parts = [`${formatQuantity(this.servings)} ${this.servings === 1 ? 'serving' : 'servings'}`];
        const summary = this.activeCalcLine ? this.activeCalcLine.nutritionSummary : this.item.nutritionSummary;
        if (summary && Number.isFinite(summary.calories)) {
          parts.push(`${Math.round(summary.calories)} cal`);
        } else {
          parts.push('Nutrition not listed');
        }
        parts.push(this.displayPrice);
        return parts.join(' · ');
      },
      plannerLinkHref() {
        return this.addedDate ? `planner.html?date=${encodeURIComponent(this.addedDate)}` : 'planner.html';
      },
    },
    actions: {
      close() {
        emit('close-customizer');
      },
      retryLoad() {
        itemResource.retry();
      },
      stepServings(delta) {
        if (!this.item) return;
        const next = Math.max(0.5, Math.min(20, Math.round((this.servings + delta) * 2) / 2));
        if (next === this.servings) return;
        this.servings = next;
        this.servingsInput = formatQuantity(next);
        this.addedMessage = '';
        runCalculation(this.item);
      },
      onServingsChange(event) {
        if (!this.item) return;
        const raw = Number(event.target.value);
        if (!Number.isFinite(raw) || raw <= 0 || raw > 20) {
          this.servingsInput = formatQuantity(this.servings);
          return;
        }
        this.servings = Math.round(raw * 100) / 100;
        this.servingsInput = formatQuantity(this.servings);
        this.addedMessage = '';
        runCalculation(this.item);
      },
      selectSingle(groupId, modifierId) {
        const item = this.item;
        if (!item) return;
        const group = item.groups.find(g => g.id === groupId);
        if (!group) return;

        let nextChoices = [];
        if (modifierId) {
          const choice = group.choices.find(c => c.modifierId === modifierId);
          if (!choice || (group.disallowUserChange && !choice.isDefault)) return;
          const defaultPortion = group.portionsEnabled && group.portions?.length
            ? (group.portions.find(p => p.isDefault) ?? group.portions[0])
            : null;
          nextChoices = [{
            modifierId: choice.modifierId,
            quantity: defaultPortion ? defaultPortion.multiplier : (choice.isDefault ? choice.defaultQuantity : 1),
            portionId: defaultPortion ? defaultPortion.id : null,
          }];
        }

        this.selectionsByGroup = {
          ...this.selectionsByGroup,
          [groupId]: nextChoices,
        };
        this.hasCustomEdits = true;
        this.addedMessage = '';
        runCalculation(item);
      },
      toggleMulti(groupId, modifierId) {
        const item = this.item;
        if (!item) return;
        const group = item.groups.find(g => g.id === groupId);
        if (!group) return;
        const choice = group.choices.find(c => c.modifierId === modifierId);
        if (!choice) return;

        const current = [...(this.selectionsByGroup?.[groupId] ?? [])];
        const existingIndex = current.findIndex(entry => entry.modifierId === modifierId);

        if (existingIndex >= 0) {
          current.splice(existingIndex, 1);
        } else {
          if (group.disallowUserChange && !choice.isDefault) return;
          if (group.maxSelections !== null && current.length >= group.maxSelections) return;
          const defaultPortion = group.portionsEnabled && group.portions?.length
            ? (group.portions.find(p => p.isDefault) ?? group.portions[0])
            : null;
          current.push({
            modifierId: choice.modifierId,
            quantity: defaultPortion ? defaultPortion.multiplier : (choice.isDefault ? choice.defaultQuantity : 1),
            portionId: defaultPortion ? defaultPortion.id : null,
          });
        }

        this.selectionsByGroup = {
          ...this.selectionsByGroup,
          [groupId]: current,
        };
        this.hasCustomEdits = true;
        this.addedMessage = '';
        runCalculation(item);
      },
      stepChoiceQuantity(groupId, modifierId, delta) {
        const item = this.item;
        if (!item) return;
        const group = item.groups.find(g => g.id === groupId);
        if (!group || group.portionsEnabled) return;
        const choice = group.choices.find(c => c.modifierId === modifierId);
        if (!choice) return;

        const current = [...(this.selectionsByGroup?.[groupId] ?? [])];
        const index = current.findIndex(entry => entry.modifierId === modifierId);
        if (index < 0) return;

        const maxQty = choice.maxQuantity ?? 100;
        const curQty = current[index].quantity;
        let nextQty;
        if (delta > 0) {
          nextQty = Math.min(maxQty, Math.max(1, Math.floor(curQty) + delta));
        } else {
          nextQty = Math.max(1, Math.ceil(curQty) + delta);
        }
        if (nextQty === curQty) return;

        current[index] = { ...current[index], quantity: nextQty };
        this.selectionsByGroup = {
          ...this.selectionsByGroup,
          [groupId]: current,
        };
        this.hasCustomEdits = true;
        this.addedMessage = '';
        runCalculation(item);
      },
      changePortion(groupId, modifierId, event) {
        const item = this.item;
        if (!item) return;
        const group = item.groups.find(g => g.id === groupId);
        if (!group || !group.portionsEnabled) return;
        const portion = (group.portions ?? []).find(p => p.id === event.target.value);
        if (!portion) return;

        const current = [...(this.selectionsByGroup?.[groupId] ?? [])];
        const index = current.findIndex(entry => entry.modifierId === modifierId);
        if (index < 0) return;

        current[index] = {
          ...current[index],
          portionId: portion.id,
          quantity: portion.multiplier,
        };
        this.selectionsByGroup = {
          ...this.selectionsByGroup,
          [groupId]: current,
        };
        this.hasCustomEdits = true;
        this.addedMessage = '';
        runCalculation(item);
      },
      resetDefaults() {
        const item = this.item;
        if (!item) return;
        abortCalculation();
        calcSeq++;
        this.servings = 1;
        this.servingsInput = '1';
        this.selectionsByGroup = createDefaultSelectionsState(item.groups);
        this.resetVersion += 1;
        this.hasCustomEdits = false;
        this.calcResult = null;
        this.calcPending = false;
        this.calcError = '';
        this.addedMessage = '';
      },
      addToPlanner() {
        const item = this.item;
        if (!item || !parseLocalDate(this.planDate)) return;

        const placement = this.activePlacement;
        const unitCents = Number.isSafeInteger(placement?.priceCents)
          ? placement.priceCents
          : (Number.isSafeInteger(item.priceCents) && !item.priceUnit ? item.priceCents : null);
        const totalPriceCents = unitCents !== null ? Math.round(unitCents * this.servings) : null;

        const summary = this.activeCalcLine ? this.activeCalcLine.nutritionSummary : item.nutritionSummary;
        const allergens = this.allergenAnalysis.reportedAllergens.map(row => row.label);
        const customizationSummary = this.activeSelectionsList.length
          ? this.activeSelectionsList
              .slice(0, 6)
              .map(sel => sel.name)
              .join(', ') + (this.activeSelectionsList.length > 6 ? ` (+${this.activeSelectionsList.length - 6} more)` : '')
          : '';

        const saved = addPlannedMeal({
          date: this.planDate,
          itemId: item.id,
          name: item.name,
          locationName: placement?.locationName || 'Campus Dining',
          stationName: placement?.stationName || null,
          servings: this.servings,
          priceCents: totalPriceCents,
          priceLabel: totalPriceCents !== null ? formatPrice(totalPriceCents) : this.displayPrice,
          customizationSummary,
          nutritionSummary: summary,
          containsAllergens: allergens,
        });

        this.addedDate = saved.date;
        this.addedMessage = `Added "${saved.name}" to your Meal Planner for ${saved.date}.`;
        emit('meal-added', saved);
      },
    },
  };
};
