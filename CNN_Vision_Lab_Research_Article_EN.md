# CNN Vision Lab: An Illustrated Research Guide

**An updated English adaptation of the Persian illustrated ADR article**  
Version reviewed against the local project on December 31, 2026

Original article text: CC BY 4.0, attributed to Kourosh Davallou and CNN Vision Lab contributors. Third-party material is excluded; see ARTICLE_LICENSE.md and THIRD_PARTY_NOTICES.md.

## Abstract

CNN Vision Lab is a research environment for reviewing MetaTrader 5 price history, visualizing Gramian Angular Summation Field (GASF) inputs, exploring market structure and experimenting with machine-learning models. This guide distinguishes chart displays from model inputs, training from live inference, and research scores from trading results. The software and examples do not establish trading profitability or constitute a trading recommendation.

The screenshots included in the accompanying PDF come from the supplied Persian illustrated article. They illustrate earlier interface states, not necessarily the current interface or settings. Some labels inside them remain in Persian.

## 1. Data, window and target

The dashboard reads broker-provided open, high, low and close (OHLC) candles and tick volume from MetaTrader 5. Tick volume is a broker's activity count and should not be represented as consolidated exchange-traded gold volume.

The ADR research example uses XAUUSD on the M15 timeframe. Its model window contains 32 closed candles, approximately eight trading hours when the series is continuous. Its label uses the next 20 candles, approximately five trading hours. Market closures and missing bars alter elapsed calendar time. Some historical features, such as POC and order blocks, need more context than the model's 32-candle window.

For a sample at time t, the ADR example defines:

```text
delta = Close[t + 20] - Close[t]
threshold = 0.20 x ADR + round_trip_cost
```

Here ADR is the mean high-minus-low range of the previous 20 observed UTC days. The label is Buy when delta exceeds the threshold, Sell when it is below the negative threshold, and Neutral otherwise. The configured round-trip cost must be recorded for each run; the current training script defaults to 0.30 price units. A historical illustration with zero cost must not be mistaken for a universal setting.

This is a classification of the final price change, not a simulation of an executed trade. It does not identify the order of stop or target hits, maximum adverse movement, execution costs, or realized profit.

## 2. GASF and model inputs

GASF converts a normalized numerical sequence into an image-like matrix. A sequence of 32 observations yields a 32-by-32 matrix per feature. The original article illustrates input previews, active model inputs and training choices. A preview of an input is not evidence that the currently loaded model uses it.

In the selected-features workflow, candidate inputs include price-derived features, tick volume, volume and TPO POC, order-block distance, AMT and K-means channels. Some inputs include availability masks. A new selection affects a future training configuration; it does not retrain the active model. Train the matching configuration and import its compatible model file before expecting Live CNN to use the new channels.

The ADR label threshold and feature normalization are distinct. Price features in the described selected-model workflow use ATR-based scaling; tick-volume scaling is handled separately. Model metadata and the actual training run are the source of truth for a particular imported model.

## 3. Training, review and live inference

The Colab workflow prepares notebooks for training or comparing models. Data uploaded to Colab is sent to Google. Training produces a new model and reports; importing a compatible model is a separate action. Test mode requires historical windows whose future outcomes are already known. Live inference uses the most recent closed window and updates as new candles close.

An example output such as Buy 42% is a model score. Without independent calibration it is not a calibrated class probability, a probability of profit, or a trade win rate. Old experimental scores apply only to the data, labels and settings of the experiment that produced them; they do not establish performance of a later ADR model.

## 4. Market profile and AMT

The AMT interface presents a TPO profile and session levels. TPO counts time brackets in which a price row was visited; the current implementation uses 30-minute brackets. The displayed value area uses a 70% TPO coverage convention. A volume POC estimated from broker tick volume is not the same as exchange-wide traded volume.

Research features can include distances to POC, VAH and VAL, value-area width, profile shape and concentration, previous-session overlap, POC migration, opening position and Initial Balance. Features that are not yet available need an availability mask. Profile shape is a heuristic, not a verified classification of the completed trading day.

The AMT overlay and its saved-history profile are separate from the CNN model. Seeing a level or selecting a feature does not mean that the loaded model consumes it. The session-time recommendation compares historical candidates; it is a research result, not a guarantee of profitable trading.

## 5. K-means and Cubic

K-means groups observations by descriptors such as Cubic slope relative to ATR, returns, range, candle body and relative tick volume. Cluster identifiers describe similarity rather than buy or sell signals. In the selected-model path, clusters can be represented as one-hot channels. The number of channels depends on the cluster count; four clusters do not imply four prediction classes.

To avoid information leakage, scaling and cluster centers must be fitted only on the training portion and applied unchanged to later validation, test and inference data. Selecting a cluster display does not replace model training or independent evaluation.

Cubic fits a third-degree polynomial to HLC3, the mean of high, low and close, over a selected window. Cubic Live shows a fitted curve and an experimental extrapolation; it is not a certain future price path. XRAY and historical matches are exploration tools, not proof that a market move will repeat. Displayed Cubic curves become model inputs only when a compatible model is trained with the corresponding features.

## 6. Range prediction and research metrics

The separate range research target divides the difference between the highest high and lowest low over the next 20 candles by the ATR available at the sample. It is distinct from the Buy/Sell/Neutral target. It does not tell which direction comes first, where to enter, or where a stop or target will be hit.

GOA-inspired hyperparameter search should be compared with a baseline given the same evaluation budget. Reports should state chronological splits, the final held-out period, class counts and metrics such as macro-F1. Macro-F1 averages class-level F1 scores; it is not a percentage of profitable trades. A held-out period becomes evidence only after a properly isolated evaluation is actually performed.

Comparisons of AMT, K-means or Cubic against a baseline should use the same history, labels, time splits and cost assumptions. Historical P&L experiments require explicit entry, exit, cost and fill assumptions and should not be presented as live profitability.

## 7. User interface and language

The interface defaults to English and offers Persian through Settings. The dashboard includes chart controls and panels for CNN, AMT, GOA, GASF, visual review and other research tools. The English/Persian translation is still under review, especially for dynamic messages, help text and loaded reports. The original screenshots may not match the current interface.

## 8. Interpretation and next steps

- Record the symbol, timeframe, history interval, label rule, cost, split and feature configuration for every training run.
- Evaluate the ADR model on an untouched chronological test set, with a confusion matrix, per-class precision and recall, and sample counts.
- Assess AMT, K-means and Cubic against matched baselines before claiming incremental value.
- Check that the imported model's metadata matches the features actually supplied during inference.
- Define and test execution, position sizing, costs and stop/target order before interpreting any backtest as a trading strategy.
- Complete a bilingual review of static text, dynamic statuses and help pages.

Until these steps have been completed, treat CNN Vision Lab as a research, visualization and model-inspection environment rather than a proven trading system.

## Illustrations

The accompanying PDF retains selected screenshots extracted from the supplied illustrated Persian article. These are historical interface examples. Figure captions in the PDF are in English; labels inside the screenshots may still be Persian or reflect older settings.

The additional screenshots supplied by Kourosh Davallou show the K-means market-regime panel, XRAY curve analysis, an imported neural network and its historical test, AMT Radar session settings, the planned training inputs and a Cubic Live chart. These are examples of particular application states, not evidence of general model performance.

In the network screenshot, the imported model reports 57.3% accuracy, matching the displayed majority-class baseline, and 33.3% balanced accuracy. It predicts every displayed test sample as Neutral, with no Sell or Buy predictions. This historical result belongs only to the model and test interval shown. The new-training diagram describes features selected for a future run; those selections do not change the active model until a compatible model is trained and imported. The Cubic chart's dotted extensions are mathematical extrapolations, not realized future prices.

## Extended guide: data and feature construction

The following sections preserve the subjects and practical examples in the extended appendix of the supplied 31-page Persian article. Where the software has changed, the descriptions above and the metadata saved with an actual model take precedence over a historical screenshot.

### The decision window

At a decision time t, the input is the 32 closed candles ending at t. The next 20 candles are not input to that decision: they become available later for constructing a historical label and evaluating it. For continuous M15 candles these correspond to roughly eight and five trading hours respectively. A weekend or missing bar can make the elapsed calendar time longer.

The historical label compares the closing price at t with the closing price at t+20. A positive final change does not mean the price never declined in between. For example, price can fall before eventually finishing higher; a long position could suffer a loss along that path. A close-to-close label alone cannot tell us the maximum drawdown, execution price or profit after costs.

### Candle data and candidate inputs

Each candle supplies an open, high, low and close. Its upper wick, lower wick and body describe its shape. Tick volume is the broker's recorded count of price updates or activity, not necessarily the number of contracts traded across the market. Session definitions, timestamps, missing candles and the broker's feed all affect calculated profiles and historical comparisons.

Candidate channels in the article include Close, Upper Wick, Lower Wick, Body, Tick Volume, daily volume POC distance, daily TPO POC distance and nearest order-block distance. The selected channels must be established from the actual training configuration and model metadata. A properly controlled comparison can train a baseline model and another model with added features using the same data, labels, chronological splits and evaluation budget. Buyer/seller strength or an order-flow label on a screen does not by itself establish that such information is available to the model.

### POC and order-block distances

The volume profile groups prices into bins using an estimate derived from available broker activity; the volume POC identifies the peak bin under that method. The TPO POC uses price visits across time brackets, historically 30-minute periods in the described implementation. The two levels can differ. Neither level guarantees support or resistance. Both depend on the observed data and the profile definition.

For the example normalization described in the original article, a POC distance is represented relative to the close and sample-time ATR:

```text
distance(POC, i) = (POC(i) - Close(i)) / (3 x ATR(t))
```

The result is clipped to the applicable input range. The exact current implementation and the model's stored preprocessing must be checked before using this expression for inference. The rule that constructs an order-block feature is not automatically identical to every rectangle drawn on the chart. A candidate zone is confirmed using the historical rule before it becomes available; compare the feature and chart definitions on the same samples rather than assuming identical names mean identical calculations.

### Availability masks

Zero distance can mean price is inside a detected order block, or it can be a placeholder because no valid order block is available. A separate availability mask distinguishes these cases: distance zero with mask one means available; distance zero with mask zero means unavailable. The same principle applies to unavailable profile levels. A constant mask can appear as a plain image; it describes availability rather than a price level.

### GASF and normalization details

For each normalized feature sequence x in the interval [-1, 1], the Gramian Angular Summation Field is:

```text
G(i,j) = x(i)x(j) - sqrt(1 - x(i)^2) sqrt(1 - x(j)^2)
```

A 32-candle sequence produces one 32-by-32 matrix per feature. The selected-model architecture discussed in the original guide also supplies the normalized sequence alongside the image representation. This is a description of that workflow, not proof that every imported model has identical architecture.

An illustrative price normalization is:

```text
x(i) = clip((Close(i) - Close(t)) / (3 x ATR(t)), -1, +1)
```

For example, if 3 x ATR is 30 price units, a distance of 15 becomes 0.5; distances of 30 and 40 both clip to 1. Clipping therefore loses information beyond the bounds. Tick volume and other non-price inputs can use different preprocessing. A chart preview selection and its window length do not establish the active model's input channels or preprocessing.

### ADR target and cost example

The earlier illustration described a threshold of 20% ADR with zero transaction cost. The updated training setting described above also allows a round-trip cost and currently defaults to 0.30 price units. As an example, if ADR is 10 and cost is 0.30, the threshold is 2.30: a change greater than 2.30 is Buy, a change below -2.30 is Sell, and a change between the boundaries is Neutral. This synthetic example is not a backtest and does not guarantee that the assumed cost matches a particular broker.

Different historical workflows may use different target definitions. Do not compare a historical review label with an ADR label as though they were necessarily identical. Preserve the saved label rule, time horizon, cost and feature definitions for each model and experiment.

## Extended guide: training and interpretation

### Training and model import

Select a research configuration, generate the relevant notebook and train it with the intended dataset and parameters. Colab receives data uploaded to it. Download the resulting model and import it into the application as a separate step. Its stored feature order, normalization, architecture and weights determine what the model expects. Changing training checkboxes does not change weights in an already imported model; using a new combination requires a compatible newly trained model.

### Historical Test and Live CNN

Test evaluates a chosen historical window. Once all 20 subsequent candles exist, its output can be compared with the corresponding historical label. Live uses the most recent closed input window and updates when new candles close, subject to available history and a compatible imported model. The original article's example required extra background history to compute profile and order-block features; requirements may vary with configuration and version.

For an illustrative output of Buy 42%, Neutral 33% and Sell 25%, Buy is simply the largest of the three model scores. Without separate calibration and validation, 42% should not be described as the probability of a profitable trade. A displayed result may also be from a different calculation time than a curve or chart preview, so check their timestamps independently.

### Historical matches

The historical matching example compares normalized 32-candle windows using four fixed price-shape features: close, upper wick, lower wick and body. Candidate windows must occur before the current decision and have their 20-candle outcomes completed; overlapping or excessively close candidates are filtered according to the implementation. A smaller distance means closer similarity under that metric, not a percentage chance of success. Display checkboxes do not necessarily change the historical matching inputs.

If a past example shows a favorable excursion of +14 and an adverse excursion of -9 for a long position, price reached those distances relative to its reference during the measured window. These two numbers alone do not indicate which happened first or whether a position made money after costs. Ten selected examples are useful for exploration but cannot establish predictive power.

The comparison display may scale a historical excursion to the current volatility context:

```text
scaled excursion = historical excursion / historical ATR x current ATR
```

Raw excursions displayed for individual historical examples should not be confused with the scaled summary. Upper and lower maxima may come from different samples, and a median of ten values is the average of the two middle values after sorting. Neither summary specifies the order of price touches, a fill, spread or realized return.

### Cubic curves and proposed features

The Cubic display fits a third-degree polynomial to HLC3 values in selected windows:

```text
HLC3 = (High + Low + Close) / 3
f(x) = a + b x + c x^2 + d x^3
```

In one historical image the blue, purple and yellow fits use 9, 21 and 30 candles, with an illustrative 20-candle extension. A continuous segment shows the fitted past and a dotted segment extrapolates the mathematical function beyond the window. Moving a selected frame can move the fitting endpoint; disabling the frame-based mode returns the anchor to the latest closed candle. The display settings do not automatically alter the CNN model.

The original article also gives a synthetic normalized-window example, f(u) = 40u^3 - 60u^2 + 19.2u + 2650. Its first, second and third derivatives are 120u^2 - 120u + 19.2, 240u - 120, and 240. The peak, inflection and valley occur at u = 0.2, 0.5 and 0.8. These derivatives are with respect to normalized position u; converting them to a per-candle time scale requires the corresponding chain-rule factors.

Slope, curvature, distances to extrema and fit error are research ideas for possible features, not evidence that the active model consumes them. The Persian source flags numerical inconsistencies in an earlier proposed infographic and uses the internally consistent example above. An earlier proposal used 9, 13 and 21-candle windows; screenshots show 9, 21 and 30. Define the actual windows explicitly in each experiment. Polynomial extrapolation can move rapidly away from realistic prices; one visually successful example is not evidence of predictive accuracy.

### Future-range research

The separate experimental range target is:

```text
future range / ATR = (max High[t+1..t+20] - min Low[t+1..t+20]) / ATR(t)
```

For synthetic future extremes of 2680 and 2650 and an ATR of 10, the range is 30 price units, or 3 ATR. This target describes a span, not whether the high or low occurs first. It does not prescribe an entry, stop, target or trade outcome. Any proposed interval or trading rule needs independent testing and must not be presented as an established live capability merely because it appears in a concept diagram.

### Historical results and evaluation

One earlier report recorded about 35.8% test accuracy against a 49.2% majority-class baseline. Those figures apply to that particular historical model and dataset; they are not results for a later ADR model. Report class counts, confusion matrix, per-class precision and recall, and an appropriate baseline alongside overall accuracy. Use time-ordered training, validation and testing with safeguards for overlapping input and label windows. An interval repeatedly used to select models or tune settings is no longer a truly untouched final test.

The research workflow should keep established functionality, historically observed behavior and proposals distinct. A model score, historical match, curve extension and future-range estimate are different outputs and need not agree. For any trading claim, define execution, entry and exit rules, costs, and how simultaneous or ambiguous price touches are handled; then test on genuinely held-out periods.
