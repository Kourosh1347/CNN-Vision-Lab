# CNN Vision Lab: An Illustrated Guide to Market Research

**Kourosh Davallou and CNN Vision Lab contributors**

Revised English edition, December 31, 2026

This revised article adapts the earlier illustrated Persian guide and describes the local research application and its newer AMT outcome analysis. The original article text is licensed under CC BY 4.0; see ARTICLE_LICENSE.md for attribution, changes, and limitations concerning third-party material. Source code is separately licensed under the terms in LICENSE.

The AMT outcome and live-chart sections document a later local development version; availability in a particular public repository revision should be checked before attempting to reproduce them.

## Abstract

CNN Vision Lab brings historical price charts, market-profile analysis, visual pattern exploration and machine learning into one research environment. Its tools ask different questions: a convolutional neural network classifies a future close-to-close move; an AMT profile summarizes past price acceptance; and a separate outcome model estimates whether specified levels or price distances will be reached within a chosen horizon. This guide explains their inputs, evaluation and limitations and shows how to read their outputs without confusing model scores with actual trading profits.

The accompanying illustrations include historical screenshots and conceptual diagrams. They document particular examples, not a promise of performance. Some screenshots retain Persian labels or show earlier versions of the interface.

## 1. A research workspace, not one prediction

The application combines charting with several independent analytical tools. Candlesticks display broker-supplied open, high, low and close prices; tick volume describes recorded market activity. The GASF and CNN panels inspect model inputs and classification results. AMT Radar builds a session profile and reference levels from saved history. K-means groups similar historical observations. Cubic and XRAY visualize fitted curves and candidate turning points. GOA and comparison notebooks provide ways to explore training configurations.

A result in one panel is not automatically an input to another. Selecting a training feature does not modify an already imported neural network. Similarly, a profile level on a chart does not establish that the model can predict its next touch. Each calculation must be interpreted using its own settings, data and timestamp.

## 2. Data and decision time

The examples in this guide use XAUUSD M15 history: one candle represents 15 minutes of recorded prices. A 32-candle input window covers approximately eight hours when the data is continuous; 20 subsequent candles cover about five hours. Weekends, market closures and missing candles extend calendar time and can make a sample unsuitable for some calculations.

Tick volume is the broker's count of recorded activity, not a consolidated count of all gold contracts traded worldwide. Different feeds, time zones and session boundaries can produce different candles, profiles and results. Record the broker, symbol, timeframe, history range and session settings when comparing experiments.

At a historical decision point, features must use only information available at or before that point. Later candles can define a label for training and evaluation, but they cannot be fed into that decision. The same rule applies to developing profiles, order blocks and volatility measures.

## 3. GASF and the CNN

The Gramian Angular Summation Field transforms a normalized time series into an image-like matrix. For normalized values x in the interval from -1 to 1, an element can be written as:

```text
G(i,j) = x(i)x(j) - sqrt(1 - x(i)^2) sqrt(1 - x(j)^2)
```

Thus, 32 observations produce a 32 by 32 matrix for each selected feature. A convolutional neural network can process these matrices together with additional normalized values in the selected-features workflow. The transformation reorganizes the supplied information; it does not create new market observations.

Candidate channels include close, upper wick, lower wick, body, tick volume, distances to volume or TPO POC, and order-block, AMT, K-means or Cubic features where supported. Availability masks can distinguish a missing level from a real zero distance. The exact feature order and preprocessing are determined by the training configuration and imported model metadata, not by the appearance of a chart preview.

Price features in the illustrated workflow may be scaled relative to ATR and clipped. A distance larger than the clipping limit becomes indistinguishable from other values beyond that limit. Tick volume and other inputs can have different normalization. Always use the preprocessing saved for the particular model.

## 4. The ADR classification example

One CNN research target classifies the final change over 20 future candles. In the described ADR workflow, the threshold is 20% of the average daily range of the previous 20 observed UTC days plus the configured round-trip cost:

```text
change = Close[t + 20] - Close[t]
threshold = 0.20 x ADR + round-trip cost
```

The label is Buy above the positive threshold, Sell below its negative, and Neutral between them. For example, an ADR of 10 and a cost of 0.30 price units give a threshold of 2.30. The applicable cost and label rule must be verified for each training run; older illustrations can use different settings.

This label only describes the final close relative to the decision close. It does not say whether price first moved in the opposite direction, whether a stop was hit, or whether an order could be filled at the assumed price. It is different from the separate target-touch analysis described later in this article.

## 5. Training, model import and evaluation

The application can generate Colab notebooks for research training and comparisons. Uploading data to Colab sends it to Google. After training, the resulting compatible model must be downloaded and imported into the application; selecting different input checkboxes does not retrain the active model. Check the stored symbol, features, normalization and model version before interpreting an output.

Test mode reviews a historical sample with an outcome that is already known. Live CNN uses the latest available closed window and a compatible imported model. A displayed Buy, Neutral or Sell percentage is a model score; without independent calibration it is not a verified probability of profit. A historical example and a live reading can also refer to different timestamps.

The supplied network screenshot illustrates why baselines matter. In that particular test the reported accuracy is 57.3%, equal to the majority-class baseline, and balanced accuracy is 33.3%. Every shown prediction is Neutral, with no Buy or Sell predictions. These numbers describe that model and test interval only and do not establish an edge. Report the confusion matrix, per-class precision and recall, class counts and an appropriate baseline alongside accuracy.

## 6. AMT Radar and market profile

Auction Market Theory examines how price moves and spends time across levels. The application's time-price opportunity, or TPO, profile groups price visits into time brackets; the described implementation uses 30-minute brackets. Its POC is the profile's most populated price row, while VAH and VAL bound a value area using a 70% TPO coverage convention. That 70% describes profile coverage, not the probability that price will return to the area.

The Initial Balance (IB) is the range established during the configured opening period. AMT Radar can display session levels, a developing profile and contextual measures such as opening location and value migration. Shapes and day-type descriptions are heuristics based on the available data; an unfinished session can still change. A POC calculated from broker tick activity is not the same as exchange-wide traded volume, and a candle-derived profile is not a live order book or proof of resting liquidity.

Select a session start and IB duration appropriate to the market and feed. Historical session recommendations compare choices on available history; they do not prove that one session is profitable. The AMT profile and the imported CNN are separate systems unless the CNN was trained with matching AMT features.

## 7. K-means: similarity, then outcomes

K-means groups observations with similar measurements. The market-regime features include candle return, range and body, relative tick activity, and a Cubic slope measure relative to ATR. Cluster numbers are identifiers rather than directions: cluster 1 is not automatically Buy and cluster 2 is not automatically Sell. Assignments may change when the data or model is refitted.

The newer outcome research uses those groups as one part of a supervised model. It also reports the historical event frequency among later test samples assigned to the current cluster. This is more informative than a cluster label alone, but a small matching sample can produce an unstable percentage, and neighboring samples can overlap. The reported frequency is an observation from that specific held-out period, not a guaranteed future win rate.

For chronological evaluation, the regime scaling and cluster centers are fitted on the earlier training history and applied to the later period. This prevents the later test observations from defining the clusters used by the model.

## 8. Learning price and profile outcomes

The separate AMT outcome research currently reads saved XAUUSD M15 history. It builds candle and developing AMT features, adds regime assignments, and trains a multi-output random forest on historical examples. The model estimates eight related events over the selected future horizon:

- The upper Buy target is touched.
- The lower Sell target is touched.
- The decision-time TPO POC is touched.
- The decision-time IB high or IB low is touched, reported separately.
- Both targets are touched, with Buy first or Sell first, reported separately.
- Both targets first appear in the same candle, where their order is unknown.

The POC and IB reference levels are fixed at the decision point for each example; they are not replaced by future developing levels. Examples without the required levels or with a gap in the future M15 window are excluded. The historical result uses the latest usable saved observation and displays its timestamp.

After training, **Live on chart** applies that fitted model to the most recent closed XAUUSD M15 broker candle, provided MT5 is connected and the required session and IB features are available. The application requests an update every 20 seconds; a new reading requires fresh broker data. It draws the two configured target levels and the current POC and IB levels, with their model estimates, and shows a chart badge with the observation time. The panel also compares the model estimates with the held-out overall and matching-cluster event frequencies. Data more than 30 minutes old is marked stale. The model is held in application memory and must be trained again after restart; live display does not retrain it.

The outcome model is separate from the imported GASF CNN. Its score is a model estimate, not a calibrated probability or a realized trade result. Compare it with the overall test event rate and the same-cluster test frequency, together with their sample counts and Brier score. A lower Brier score is better, but a useful assessment also needs an appropriate baseline and further independent periods.

## 9. Target distance, costs and pip settings

The outcome analysis uses a configurable horizon, with 20 candles as the default, and a configurable target, commonly illustrated as 100 pips. For each historical decision close, it checks the future candle highs and lows against a symmetric target distance:

```text
distance = (target pips + spread pips + commission pips + slippage pips) x pip size
upper target = decision close + distance
lower target = decision close - distance
```

Spread, commission and slippage are user-supplied assumptions; zero costs do not describe every broker. The application can use available broker symbol specifications to suggest a price increment and help convert a commission quoted per lot using tick information. A broker's point, tick and a trader's convention for a pip are not necessarily identical, especially for XAUUSD. Review the suggested pip size, account currency and conversion inputs and override them where appropriate. A dollar amount per pip also depends on contract size, position size and currency conversion; a price movement alone does not determine account profit.

The analysis checks whether a threshold was touched at any time in the horizon. A rise and subsequent fall can therefore trigger both directions. If their first touches occur in different candles, their order is known at candle resolution; if both occur in one candle, OHLC cannot reveal their order. The model reports that ambiguity separately. It does not simulate stops, position sizing, bid/ask execution, actual fills or realized P&L, so a target hit must not be presented as a profitable completed trade.

For example, a 100-pip target at 0.01 price units per pip means a 1.00-unit move before the entered costs. A 90% Buy-target estimate and a 90% Sell-target estimate can both appear because each is a separate event over the same horizon, not a choice between mutually exclusive trades. They do not imply a 90% trading win rate.

## 10. Chronological testing and evidence

For the outcome model, the earlier 80% of the history is used for training and the later 20% for testing. A horizon-sized gap before the split removes training anchors whose future labels would reach into the test period. Samples still require sufficient valid history and completed future candles. The application reports the test interval, train and test sample counts, overall event rates, matching-cluster counts and Brier scores.

A single held-out interval is useful but not conclusive. Overlapping forward windows make samples dependent, market conditions change, and repeatedly selecting settings against the same test period can overfit it. Stronger research reserves an additional untouched period or uses carefully designed walk-forward evaluation, compares with a simple baseline, and assesses stability across brokers, dates and plausible costs. Confidence and calibration should be measured before interpreting percentages as probabilities.

## 11. Cubic curves, XRAY and historical matches

Cubic fits a third-degree polynomial to HLC3, the mean of high, low and close, over a chosen historical window. A solid fitted segment describes the selected past observations; a dotted extension extrapolates the fitted formula. Extrapolation can rapidly move away from plausible prices and does not establish a future path. XRAY presents candidate nodes and agreement between selected windows for visual inspection; a detected historical turn is not itself a validated trading rule.

Historical matching compares past candle shapes with a current window under a defined similarity metric. A small distance means that samples are close under that metric, not that a move has a particular probability of recurring. Future highs and lows can summarize favorable and adverse excursions, but they do not establish their order, execution or profit. Preserve the lookback, feature set and exclusion rules when interpreting examples.

## 12. Range research and comparison experiments

Another research target measures the span between the highest high and lowest low of the next 20 candles, divided by the ATR available at the decision point. It estimates a future range, not the order in which the extremes occur or a Buy or Sell trade. A curve projection, a range estimate, a CNN class score and an AMT outcome score answer distinct questions.

When comparing feature sets or GOA-inspired search with a baseline, use the same history, target, chronological partitions and evaluation budget. Record all settings and distinguish a completed experiment from a proposed one. A final test repeatedly used to choose features or tune thresholds is no longer an untouched final test.

## 13. Practical research checklist

- Confirm the broker feed, symbol, timeframe, saved-history endpoint and session settings.
- Record model version, features, target definition, horizon, pip size and cost assumptions.
- Check that a compatible trained model is imported before interpreting CNN outputs.
- For AMT outcomes, review the test interval, sample counts, baseline rates, cluster frequency and Brier scores.
- On the live chart, check the closed-candle timestamp and whether broker data is stale; the display does not train the model.
- Treat POC, IB and target touches as historical events under the stated candle assumptions, not completed trades.
- Test any actual strategy with explicit entries, exits, stops, position sizing, spreads, slippage, commissions and realistic execution.

The current application is a research and visualization environment. Its charts, models and historical percentages do not establish future returns or recommend a trade.

## 14. Candle measurements and volatility

At a closed candle t, let O, H, L and C denote its open, high, low and close, and let V denote broker tick volume. The following formulas distinguish the geometry of a candle from the direction of its close:

```text
body = abs(C[t] - O[t])
upper wick = H[t] - max(O[t], C[t])
lower wick = min(O[t], C[t]) - L[t]
HLC3 = (H[t] + L[t] + C[t]) / 3
TR[t] = max(H[t] - L[t], abs(H[t] - C[t-1]), abs(L[t] - C[t-1]))
simple ATR14[t] = mean(TR[t-13], ..., TR[t])
```

True range accounts for a gap relative to the previous close. An ATR-scaled distance, such as (C - POC) / ATR14, expresses a price difference relative to recent movement. A zero or unavailable denominator requires an explicit guard or missing-value treatment. Some workflows use different ATR conventions, so the model's own preprocessing and metadata govern its inputs.

## 15. From normalized values to CNN scores

For each normalized input x[i] in [-1, 1], define angle phi[i] = arccos(x[i]). The GASF matrix entry is cos(phi[i] + phi[j]), which expands to the formula in Section 3. A 32-point series therefore produces 1,024 pairwise entries per channel. Scaling and clipping determine what information the matrix retains; the picture is a transformation of the original window, not a separate market data source.

Convolution filters learn local patterns in these matrices. In the selected-feature architecture, the convolutional output and a branch of normalized input values feed later layers. Training adjusts weights using labeled examples; inference applies the saved weights. The output scores depend on the model, its label definition and its preprocessing. They should be assessed on data that was not used for fitting or model selection.

## 16. TPO profile and Initial Balance calculation

For a session starting at the chosen UTC hour, the described implementation groups observations into 30-minute brackets and divides prices into rows. For this XAUUSD research implementation, the default row size is 0.50 price units. A row touched by a bracket contributes one TPO to that row for that bracket, even if more than one M15 candle in the same bracket touches it. Candle high and low approximate the touched range; they do not reveal every individual transaction.

```text
TPO count[row] = number of brackets whose observed range touches row
TPO POC = center of a row with the highest TPO count
POC concentration = maximum row count / sum of row counts
IB high = maximum high during the configured initial period
IB low  = minimum low during the configured initial period
IB range = IB high - IB low
```

When POC counts tie, this implementation chooses a tied row closest to the profile midpoint. Its value-area procedure begins at POC and repeatedly adds the adjacent row with the larger count until reaching the target coverage or it can no longer expand. The displayed boundaries describe the selected rows. Because rows are discrete, actual included coverage can exceed 70%; gaps can also stop this particular expansion early. No normal distribution or 70% probability of a later return follows from the coverage setting.

At the observation time, distances to POC and IB are normalized by a volatility scale. Prior-value overlap compares the price intersection of two value areas with the smaller of their widths, subject to a minimum row size. Session boundaries, missing candles and row size affect the resulting features. A developing session and its levels may change when another candle closes.

## 17. K-means regime construction

The outcome workflow builds a five-dimensional feature vector from data available through each closed candle. Its definitions include:

```text
return percent = 100 * (C[t] / C[t-1] - 1)
range percent  = 100 * (H[t] - L[t]) / C[t]
body ratio     = (C[t] - O[t]) / (H[t] - L[t])
relative volume = (log(1 + V[t]) - rolling mean) / rolling standard deviation
cubic slope feature = endpoint slope of 16-close cubic fit / ATR
```

The implementation handles a zero candle range and zero volume variation with zero-valued ratios, and the slope requires enough candles and positive ATR. It standardizes the five columns using means and scales fitted on the training prefix. K-means then minimizes within-cluster squared Euclidean distances in standardized space. At inference, the nearest saved centroid determines a one-hot regime indicator. The cluster centers are ordered by their fitted return feature for consistent numbering within a model; their numbers are not trading instructions and can change on refitting.

The standalone K-means panel refits on its selected recent lookback. The outcome model uses an encoder fitted on its earlier training prefix; these two views are not necessarily the same fitted clustering.

## 18. Outcome labels and random forest

Let H be the future candle horizon, D the cost-adjusted distance defined in Section 9, and R a POC or IB level fixed at decision time t. Each historical outcome is a binary label:

```text
Buy touch  = 1 if max(high[t+1], ..., high[t+H]) >= C[t] + D
Sell touch = 1 if min(low[t+1], ..., low[t+H]) <= C[t] - D
Level touch = 1 if any future candle has low <= R <= high
```

The first candle indices containing the Buy and Sell thresholds determine the ordered outcomes. Equal indices mean both first touches occurred in one candle and the intrabar sequence is unknown. All events are evaluated independently, so their estimates need not sum to 100%.

The current historical implementation combines causal candle features, developing profile features and one-hot regime channels. It fits an 80-tree multi-output random forest with maximum depth 10 and minimum leaf size 60, using random state 42. A forest estimate aggregates class probabilities across its trees; it is a model score, not proof of calibrated odds. The settings describe the implementation reviewed for this edition, and later versions can differ.

## 19. How to read the evaluation

For an event with binary outcome y[i] and model estimate p[i], the Brier score is mean((p[i] - y[i]) squared). Zero is perfect; compare the score on the same observations with a simple base-rate predictor rather than reading it in isolation. The test base rate is the fraction of held-out examples where the event occurred. The similar-regime rate is that fraction among held-out examples assigned to the latest observation's regime. This retrospective subgroup rate uses future outcomes from the held-out period and is a comparison statistic, not a real-time feature or a second forecast.

For the three-class CNN, precision for a class is true positives divided by all predictions of that class; recall is true positives divided by all actual examples of that class. F1 is 2 * precision * recall / (precision + recall), where defined; macro-F1 averages the class F1 values. Balanced accuracy averages class recalls. When a class has no predictions, precision may be undefined and must be reported consistently rather than treated as evidence of successful detection.

The sample count is not the number of independent trades: consecutive anchors can share many future candles. A separate untouched test and repeated chronological evaluation help assess stability. Neither a high historical touch rate nor a small Brier score alone includes a stop, actual bid/ask fills, financing, position sizing or realized profitability.

## 20. Reproducing and sharing the research

Record the software revision, data source and period, timestamp convention, instrument specifications, feature definitions, training/test boundaries, random seed and complete configuration. For AMT outcome research, also record K, session start, IB duration, pip size, target, horizon and cost assumptions. Save the evaluation and sample counts together with the model. Repeatedly changing settings after inspecting the same test can overfit that period, even when the split is chronological.

The illustrated order-book heatmap is a conceptual explanation of resting liquidity and executed orders. The candle-derived AMT and K-means workflows described here do not reconstruct full depth of market or establish absorption from OHLC candles. Do not assume that an illustration represents a data feed or algorithm provided by the current application.

## Illustrations and attribution

The figures that follow include English conceptual redraws, screenshots from the supplied Persian article and six additional screenshots supplied by Kourosh Davallou. They illustrate historical interface states, including K-means, XRAY, a neural-network test, AMT settings, training inputs and Cubic curves. Some embedded labels are Persian and some screens predate the outcome-learning feature. Figure captions are English. Third-party marks and material remain subject to their respective owners' rights; see ARTICLE_LICENSE.md and THIRD_PARTY_NOTICES.md.
